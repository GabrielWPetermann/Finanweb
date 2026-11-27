// Recebimento de um movimento (venda, compra, folha ou o formato interno v1),
// seja qual for o caminho por onde ele chegou: socket, REST ou SOAP.
//
// Os tres passam pelas mesmas conferencias: namespace conhecido, tamanho,
// XSD. Venda e compra dos setores (entrada-v2, saida-v2) sao lancadas na
// hora, e quem mandou ja recebe na resposta se entrou, se atualizou um
// lancamento em aberto ou se era repetido. A folha (que vira um pagamento por
// funcionario) e o v1 interno continuam na caixa de entrada de /socket,
// esperando alguem aprovar. Se o lancamento automatico falhar do nosso lado,
// o arquivo tambem vai para a caixa, para nao se perder.

import { prisma } from "@/lib/db";
import { importarMovimento } from "@/lib/importacao";
import { detectarMovimento, guardarRecebido, type TipoMovimento } from "@/lib/socket/caixa-entrada";
import { MAX_BYTES_XML, validarContraXsd, type SchemaXml } from "@/lib/xml/validador";

/** Data e hora para o nome do arquivo na caixa de entrada: 20261111T153012. */
export function carimbo(): string {
  return new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
}

// LANCADO: entrou pelo menos um lancamento novo (e talvez atualizou outros).
// ATUALIZADO: nada novo, mas lancamento em aberto mudou de status/vencimento.
// DUPLICADO: tudo ja tinha sido lancado, sem mudanca.
// SEM_LANCAMENTO: so cancelamentos de algo que nunca entrou.
// AGUARDANDO_APROVACAO: foi para a caixa de entrada (folha, v1, ou falha ao lancar).
export type SituacaoEnvio = "LANCADO" | "ATUALIZADO" | "DUPLICADO" | "SEM_LANCAMENTO" | "AGUARDANDO_APROVACAO";

export interface ResumoLancamento {
  qtdLancados: number;
  qtdAtualizados: number;
  qtdRepetidos: number;
  valorLancado: number;
}

export type ResultadoRecebimento =
  | { ok: true; tipo: TipoMovimento; schema: SchemaXml; situacao: SituacaoEnvio; mensagem: string; resumo?: ResumoLancamento }
  | {
      ok: false;
      // NAO_E_MOVIMENTO: namespace que nao e de movimento aceito aqui.
      // INVALIDO: grande demais ou reprovado no XSD. FALHA: erro do nosso lado.
      motivo: "NAO_E_MOVIMENTO" | "INVALIDO" | "FALHA";
      erro: string;
    };

// Os outros setores so mandam os contratos de /contratos. O v1 e o formato
// interno do Finanweb, aceito so pelo socket (reimportar o que foi exportado).
const SCHEMAS_DOS_SETORES = new Set<SchemaXml>(["entrada-v2.xsd", "saida-v2.xsd", "folha-v1.xsd"]);
// Lancados na chegada, sem aprovacao.
const LANCADOS_NA_CHEGADA = new Set<SchemaXml>(["entrada-v2.xsd", "saida-v2.xsd"]);

// Dono das importacoes automaticas no Historico. Inativo: nao entra pela tela.
const USUARIO_INTEGRACAO = "integracao-automatica";

async function idUsuarioIntegracao(): Promise<string> {
  const usuario = await prisma.usuario.upsert({
    where: { username: USUARIO_INTEGRACAO },
    create: {
      username: USUARIO_INTEGRACAO,
      senha: crypto.randomUUID(),
      nomeEquipe: "Lançamento automático dos envios",
      ativo: false,
    },
    update: {},
    select: { id: true },
  });
  return usuario.id;
}

const MENSAGEM_CAIXA = "Recebido. O lançamento acontece quando o Financeiro aprovar a importação.";

async function paraCaixa(
  conteudo: string,
  metadados: { remetente: string; nomeArquivo: string; tipo: TipoMovimento },
  schema: SchemaXml,
  mensagem = MENSAGEM_CAIXA
): Promise<ResultadoRecebimento> {
  try {
    await guardarRecebido(metadados, conteudo);
  } catch (erro) {
    console.error(erro);
    return { ok: false, motivo: "FALHA", erro: "não pôde ser guardado no Finanweb. Tente de novo." };
  }
  return { ok: true, tipo: metadados.tipo, schema, situacao: "AGUARDANDO_APROVACAO", mensagem };
}

/** Lanca venda ou compra na hora; o que der errado do nosso lado vai para a caixa. */
async function lancarNaChegada(
  conteudo: string,
  metadados: { remetente: string; nomeArquivo: string; tipo: TipoMovimento },
  schema: SchemaXml
): Promise<ResultadoRecebimento> {
  let r;
  try {
    // O nome decide XML x CSV na importacao; pelo socket pode vir sem .xml.
    const nome = /\.xml$/i.test(metadados.nomeArquivo) ? metadados.nomeArquivo : `${metadados.nomeArquivo}.xml`;
    r = await importarMovimento(metadados.tipo, nome, conteudo, await idUsuarioIntegracao());
  } catch (erro) {
    console.error(erro);
    r = { ok: false as const, erro: String(erro) };
  }
  const base = { ok: true as const, tipo: metadados.tipo, schema };
  const resumo = (lancados: number): ResumoLancamento => ({
    qtdLancados: lancados,
    qtdAtualizados: r.qtdAtualizados ?? 0,
    qtdRepetidos: r.qtdRepetidos ?? 0,
    valorLancado: lancados > 0 ? (r.valorTotal ?? 0) : 0,
  });

  if (r.ok) {
    const lancados = r.qtdRegistros ?? 0;
    const partes = [
      lancados > 0 ? `${lancados} lançado(s)` : null,
      r.qtdAtualizados ? `${r.qtdAtualizados} atualizado(s)` : null,
      r.qtdRepetidos ? `${r.qtdRepetidos} já lançado(s) antes, sem mudança` : null,
    ].filter(Boolean);
    console.log(`${metadados.nomeArquivo} de ${metadados.remetente}: ${partes.join(", ")}`);
    return {
      ...base,
      situacao: lancados > 0 ? "LANCADO" : "ATUALIZADO",
      mensagem: `Lançado no Financeiro: ${partes.join(", ")}.`,
      resumo: resumo(lancados),
    };
  }
  if (r.semLancamento === "DUPLICADO") {
    return {
      ...base,
      situacao: "DUPLICADO",
      mensagem: `Duplicado: os ${r.qtdRepetidos} registro(s) já tinham sido lançados (mesma origem e referência), sem mudança de status ou vencimento. Nada foi alterado.`,
      resumo: resumo(0),
    };
  }
  if (r.semLancamento === "CANCELADO") {
    return { ...base, situacao: "SEM_LANCAMENTO", mensagem: "Nada para lançar: todos os registros estão CANCELADO e nunca foram lançados.", resumo: resumo(0) };
  }
  // Falha do nosso lado (banco, Blob, corrida com outra importacao): o arquivo
  // ja passou no XSD, entao fica guardado para lancar pela tela.
  console.error(`lançamento automático de ${metadados.nomeArquivo} falhou: ${r.erro}`);
  return paraCaixa(
    conteudo,
    metadados,
    schema,
    "Recebido, mas não pôde ser lançado agora. Ficou na caixa de entrada do Financeiro para lançar pela tela."
  );
}

export async function receberMovimento(
  conteudo: string,
  { remetente, nomeArquivo, aceitaV1 = false }: { remetente: string; nomeArquivo: string; aceitaV1?: boolean }
): Promise<ResultadoRecebimento> {
  if (Buffer.byteLength(conteudo, "utf8") > MAX_BYTES_XML) {
    return { ok: false, motivo: "INVALIDO", erro: "o limite é de 10 MB por XML." };
  }

  const formato = detectarMovimento(conteudo);
  if (!formato || (!aceitaV1 && !SCHEMAS_DOS_SETORES.has(formato.schema))) {
    return {
      ok: false,
      motivo: "NAO_E_MOVIMENTO",
      erro: "não é um movimento do Finanweb. Os formatos aceitos estão na página /contratos do Finanweb.",
    };
  }

  // Validar ja na chegada da a resposta na hora para quem mandou.
  const erros = await validarContraXsd(conteudo, formato.schema);
  if (erros.length > 0) {
    return { ok: false, motivo: "INVALIDO", erro: `não passou no XSD: ${erros.slice(0, 3).join(" ")}` };
  }

  const metadados = { remetente, nomeArquivo, tipo: formato.tipo };
  return LANCADOS_NA_CHEGADA.has(formato.schema)
    ? lancarNaChegada(conteudo, metadados, formato.schema)
    : paraCaixa(conteudo, metadados, formato.schema);
}

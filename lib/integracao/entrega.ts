// Entrega de uma mensagem do Financeiro a outro setor pela API dele, no
// modelo publish-find-bind: o setor publicou no registry o servico que recebe
// a mensagem (find), e o Finanweb chama o endpoint publicado (bind) com a
// chave que aquele setor emitiu para o Financeiro. Com mais de uma versao
// ativa (o Compras publicou a 1.0 e a 2.0), vale a mais nova.
//
// Setor que nao publicou no registry mas informou onde recebe fica em
// ENDPOINTS_CONHECIDOS, com o formato que ele aceita.
//
// A chave fica so em variavel de ambiente, CHAVE_SETOR_<SETOR> (por exemplo
// CHAVE_SETOR_COMPRAS), nunca no codigo nem no banco. Cada chamada fica no
// historico (lib/integracao/historico.ts), e o que falhou e tentado de novo.
// O socket e a busca do proprio setor (GET /api/v1/avisos-pagamento ou
// /avisos-recebimento) continuam valendo.

import { xmlParaDocumento } from "@/lib/integracao/documento";
import { enviarComHistorico, reenviarPendentes, variavelDaChave } from "@/lib/integracao/historico";
import { ENVIOS_SOAP, lerCanal } from "@/lib/integracao/canal";
import { semDeclaracao } from "@/lib/integracao/soap";
import { chamarSoap, SERVICOS_SOAP } from "@/lib/integracao/soap-cliente";
import { buscarServicos, type Servico } from "@/lib/registro";

export { variavelDaChave };

interface Destino {
  endpoint: string;
  // xml: o XML do contrato, chave em Authorization (servico do registry).
  // documento: o envelope da API de interoperabilidade de Vendas
  // (lib/integracao/documento.ts), chave em X-API-Key.
  formato: "xml" | "documento";
  versao?: string;
}

// A API de interoperabilidade de Vendas recebe tudo o que vem do Financeiro
// num endpoint so, informado por eles na mensagem de integracao.
const ENDPOINTS_CONHECIDOS: Record<string, Destino> = {
  vendas: {
    endpoint: "https://api-interoperabilidade-production.up.railway.app/api/v1/integracoes/financeiro",
    formato: "documento",
  },
};

export type ResultadoEntrega =
  | { entregue: true; endpoint: string; status: number }
  | { entregue: false; motivo: string };

/** Compara versoes "2.0" e "1.10" numericamente, parte por parte. */
export function compararVersoes(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(/[.-]/).map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Onde entregar: o servico publicado mais novo, ou o endereco conhecido. */
async function acharDestino(setor: string, servico: string): Promise<Destino | null> {
  const publicados = (await buscarServicos({ setor, nome: servico, protocolo: "REST", situacao: "ATIVO" }, "")).filter(
    (s) => s.operacao?.toUpperCase() === "POST"
  );
  const [maisNovo] = publicados.sort(
    (a: Servico, b: Servico) =>
      compararVersoes(b.versao, a.versao) || (b.atualizadoEm ?? "").localeCompare(a.atualizadoEm ?? "")
  );
  if (maisNovo) return { endpoint: maisNovo.endpoint, formato: "xml", versao: maisNovo.versao };
  return ENDPOINTS_CONHECIDOS[setor] ?? null;
}

/**
 * Manda o XML para o servico REST do setor cujo nome contem `servico`
 * (procurado no registry) ou para o endereco conhecido dele, e grava no
 * historico. Nunca lanca: quem chama ja gravou o que importa.
 */
export async function entregarAoSetor(setor: string, servico: string, xml: string): Promise<ResultadoEntrega> {
  try {
    // Canal SOAP escolhido na tela Web services (so onde o WSDL recebe isso).
    const envioSoap = ENVIOS_SOAP[setor]?.[servico];
    if (envioSoap && (await lerCanal(setor)) === "SOAP") {
      const id = /<\w+[^>]*\sid="([^"]+)"/.exec(xml)?.[1] ?? `${Date.now()}`;
      const p = SERVICOS_SOAP[envioSoap.servico].prefixo;
      const corpo = `    <${p}:${envioSoap.involucro}>
${semDeclaracao(xml)}
    </${p}:${envioSoap.involucro}>`;
      const chamada = await chamarSoap(envioSoap.servico, envioSoap.operacao, corpo, {
        chave: `${setor}:${id}`,
        descricao: `${servico} ${id} (SOAP ${envioSoap.operacao}${envioSoap.servico.endsWith("-simulador") ? ", simulador" : ""})`,
      });
      await reenviarPendentes(3);
      return chamada.ok
        ? { entregue: true, endpoint: chamada.url, status: chamada.status! }
        : { entregue: false, motivo: `SOAP ${envioSoap.operacao}: ${chamada.erro}` };
    }

    const destino = await acharDestino(setor, servico);
    if (!destino) {
      return { entregue: false, motivo: `${setor} não publicou "${servico}" (REST, POST) no registry nem tem endereço conhecido` };
    }

    // O id do aviso identifica a mensagem: o mesmo id e o mesmo aviso.
    const id = /<\w+[^>]*\sid="([^"]+)"/.exec(xml)?.[1] ?? `${Date.now()}`;
    const documento = destino.formato === "documento";
    const resultado = await enviarComHistorico({
      chave: `${setor}:${id}`,
      setor,
      descricao: `${servico} ${id}${destino.versao ? ` (v${destino.versao})` : ""}`,
      url: destino.endpoint,
      contentType: documento ? "application/json" : "application/xml; charset=utf-8",
      cabecalhoChave: documento ? "X-API-Key" : "Authorization",
      corpo: documento ? JSON.stringify({ documento: xmlParaDocumento(xml) }) : xml,
      sucessoNoCorpo: documento,
    });

    // Aproveita a chamada para tentar de novo o que falhou antes.
    await reenviarPendentes(3);

    if (resultado.ok) return { entregue: true, endpoint: destino.endpoint, status: resultado.status };
    if (resultado.status === null && resultado.resposta.startsWith("sem ")) return { entregue: false, motivo: resultado.resposta };
    return {
      entregue: false,
      motivo:
        resultado.status === null
          ? `falha ao chamar ${setor}: ${resultado.resposta}`
          : `${destino.endpoint} respondeu ${resultado.status}: ${resultado.resposta.slice(0, 300)}`,
    };
  } catch (erro) {
    return { entregue: false, motivo: `falha ao chamar ${setor}: ${String(erro)}` };
  }
}

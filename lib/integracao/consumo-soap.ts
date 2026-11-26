// O que o Financeiro faz com os web services SOAP dos setores
// (lib/integracao/soap-cliente.ts):
//
//   Vendas   antes de dar baixa num recebimento, confere no Vendas o status
//            do pedido (ConsultarStatusPedido) e o pedido inteiro
//            (ConsultarPedido); ConsultarSaude ve se o servico esta no ar.
//   RH       antes de pagar a folha, confere a situacao de cada funcionario
//            no cadastro do RH (ListarColaboradores): desligado ou afastado
//            na folha pendente aparece em destaque.
//   Compras  manda o aviso de pagamento de uma despesa baixada
//            (EnviarAvisoPagamento) e as pendencias em aberto com os
//            fornecedores (EnviarRespostaPendencias), no soap:Body, dentro
//            do involucro do Compras.

import { prisma } from "@/lib/db";
import { chamarSoap, elemento, operacao, type ChamadaSoap, type No } from "@/lib/integracao/soap-cliente";
import { semDeclaracao } from "@/lib/integracao/soap";
import { montarAvisoPagamento } from "@/lib/socket/avisos";
import { REGEX_REFERENCIA_FOLHA, responderConsulta, situacaoPagamento } from "@/lib/socket/consultas";
import { validarContraXsd } from "@/lib/xml/validador";

const texto = (v: unknown): string =>
  v === undefined || v === null ? "" : typeof v === "object" ? String((v as No)["#text"] ?? "") : String(v);

/** dadosJson das respostas do Vendas: JSON dentro de uma string. */
function dadosJson(chamada: ChamadaSoap): unknown {
  const corpo = Object.values(chamada.corpo ?? {})[0] as No | undefined;
  const bruto = texto(corpo?.dadosJson);
  if (!bruto) return null;
  try {
    return JSON.parse(bruto);
  } catch {
    return bruto;
  }
}

export interface RespostaVendas {
  chamada: ChamadaSoap;
  codigo: string;
  mensagem: string;
  dados: unknown;
}

function respostaVendas(chamada: ChamadaSoap): RespostaVendas {
  const corpo = (Object.values(chamada.corpo ?? {})[0] ?? {}) as No;
  return { chamada, codigo: texto(corpo.codigo), mensagem: texto(corpo.mensagem), dados: dadosJson(chamada) };
}

// ------------------------------------------------------------------ Vendas

export async function vendasConsultar(
  op: "ConsultarSaude" | "ConsultarPedido" | "ConsultarStatusPedido",
  idPedido?: string
): Promise<RespostaVendas> {
  const filhos = op === "ConsultarSaude" ? [] : [elemento("vendas", "idPedido", idPedido ?? "")];
  return respostaVendas(await chamarSoap("vendas", op, operacao("vendas", op, filhos)));
}

/** Procura o status em qualquer nivel do dadosJson ({status}, {pedido:{status}}...). */
function statusDe(dados: unknown): string {
  if (!dados || typeof dados !== "object") return "";
  const o = dados as Record<string, unknown>;
  for (const k of ["status", "statusPedido", "situacao"]) if (typeof o[k] === "string") return o[k] as string;
  for (const v of Object.values(o)) {
    const achado = statusDe(v);
    if (achado) return achado;
  }
  return "";
}

export interface ConferenciaRecebimento {
  referencia: string;
  // Id mandado no ConsultarStatusPedido (o Vendas usa so o numero: V-514 -> 514).
  consultadoComo: string;
  cliente: string;
  valor: number;
  statusFinanceiro: string;
  statusVendas: string;
  encontrado: boolean;
  // Falha do servico (chave, rede, 5xx), nao "pedido nao encontrado".
  erro?: string;
}

/**
 * Id do pedido no Vendas a partir da referencia gravada aqui. Os pedidos
 * deles sao numericos; os envios chegam como "V-514" (pedido 514) ou "508".
 * "FAT-818" e numero de faturamento, nao de pedido: vai como esta.
 */
export function idPedidoVendas(referencia: string): string {
  const m = /^(?:V|PED|PEDIDO)-?(\d+)$/i.exec(referencia.trim());
  return m ? m[1] : referencia.trim();
}

const NAO_ENCONTRADO = /n[ãa]o encontrad|not found/i;

/** Recebimentos pendentes vindos do Vendas, conferidos um a um no SOAP deles. */
export async function conferirRecebimentosNoVendas(limite = 10): Promise<{ linhas: ConferenciaRecebimento[]; ultima?: ChamadaSoap }> {
  const pedidos = await prisma.pedidoAgrupado.findMany({
    where: { origem: "vendas", referencia: { not: null } },
    select: { referencia: true, status: true, valorTotal: true, cliente: { select: { nome: true } } },
    orderBy: { dataPedido: "desc" },
    take: 200,
  });
  const pendentes = pedidos.filter((p) => situacaoPagamento(p.status) === "PENDENTE").slice(0, limite);
  const linhas: ConferenciaRecebimento[] = [];
  let ultima: ChamadaSoap | undefined;
  for (const p of pendentes) {
    const consultadoComo = idPedidoVendas(p.referencia!);
    const r = await vendasConsultar("ConsultarStatusPedido", consultadoComo);
    ultima = r.chamada;
    const naoEncontrado = !r.chamada.ok && NAO_ENCONTRADO.test(`${r.chamada.erro} ${r.mensagem}`);
    linhas.push({
      referencia: p.referencia!,
      consultadoComo,
      cliente: p.cliente.nome,
      valor: Number(p.valorTotal),
      statusFinanceiro: p.status,
      statusVendas: r.chamada.ok ? statusDe(r.dados) || r.codigo || r.mensagem : naoEncontrado ? "não encontrado" : "",
      encontrado: r.chamada.ok,
      erro: r.chamada.ok || naoEncontrado ? undefined : r.chamada.erro,
    });
    // Chave ou servico fora: nao adianta insistir nos outros.
    if (!r.chamada.ok && !naoEncontrado && (r.chamada.status === 401 || r.chamada.status === null || r.chamada.status >= 500)) break;
  }
  return { linhas, ultima };
}

// ---------------------------------------------------------------------- RH

export interface Colaborador {
  id: string;
  nome: string;
  cpf: string;
  cargo: string;
  setor: string;
  status: string;
}

export async function rhListarColaboradores(): Promise<{ chamada: ChamadaSoap; colaboradores: Colaborador[] }> {
  const chamada = await chamarSoap("rh", "ListarColaboradores", operacao("rh", "ListarColaboradores"));
  const corpo = (chamada.corpo?.ListarColaboradoresResponse ?? {}) as No;
  const lista = ((corpo.colaboradores as No | undefined)?.colaborador ?? []) as No | No[];
  const colaboradores = (Array.isArray(lista) ? lista : [lista]).map((c) => ({
    id: texto(c.id_colaborador),
    nome: texto(c.nome),
    cpf: texto(c.cpf).replace(/\D/g, ""),
    cargo: texto(c.cargo),
    setor: texto(c.setor),
    status: texto(c.status),
  }));
  return { chamada, colaboradores };
}

export async function rhConsultarStatus(idColaborador: string): Promise<{ chamada: ChamadaSoap; status: string; mensagem: string }> {
  const chamada = await chamarSoap(
    "rh",
    "ConsultarStatusColaborador",
    operacao("rh", "ConsultarStatusColaborador", [elemento("rh", "id_colaborador", idColaborador)])
  );
  const corpo = (chamada.corpo?.ConsultarStatusColaboradorResponse ?? {}) as No;
  return { chamada, status: texto(corpo.status), mensagem: texto(corpo.mensagem) };
}

export interface ConferenciaFolha {
  folha: string;
  cpf: string;
  nome: string;
  valor: number;
  statusRh: string;
  alerta: boolean;
}

/** Folha pendente cruzada com o cadastro do RH pelo CPF. */
export async function conferirFolhaNoRh(): Promise<{ chamada: ChamadaSoap; linhas: ConferenciaFolha[] }> {
  const { chamada, colaboradores } = await rhListarColaboradores();
  const porCpf = new Map(colaboradores.map((c) => [c.cpf, c]));
  const despesas = await prisma.despesaAgrupada.findMany({
    where: { origem: "rh", referencia: { not: null } },
    select: { referencia: true, status: true, valor: true, fornecedor: { select: { nome: true } } },
    take: 1000,
  });
  const linhas = despesas
    .filter((d) => situacaoPagamento(d.status) === "PENDENTE")
    .map((d) => ({ d, partes: REGEX_REFERENCIA_FOLHA.exec(d.referencia ?? "") }))
    .filter((x) => x.partes)
    .map(({ d, partes }) => {
      const c = porCpf.get(partes![2]);
      const statusRh = chamada.ok ? (c?.status ?? "NÃO CADASTRADO") : "";
      return {
        folha: partes![1],
        cpf: partes![2],
        nome: d.fornecedor.nome,
        valor: Number(d.valor),
        statusRh,
        alerta: chamada.ok && statusRh !== "ATIVO" && statusRh !== "FERIAS",
      };
    })
    .sort((a, b) => Number(b.alerta) - Number(a.alerta) || a.nome.localeCompare(b.nome, "pt-BR"));
  return { chamada, linhas };
}

// ----------------------------------------------------------------- Compras

export interface ConfirmacaoCompras {
  chamada: ChamadaSoap;
  situacao: string;
  seq: string;
  mensagem: string;
}

function confirmacao(chamada: ChamadaSoap): ConfirmacaoCompras {
  const c = (chamada.corpo?.confirmacaoEnvio ?? {}) as No;
  return { chamada, situacao: texto(c.situacao), seq: texto(c.seq), mensagem: texto(c.mensagem) };
}

/** Aviso de pagamento de uma despesa do Compras ja baixada, pelo SOAP. */
export async function comprasEnviarAvisoPagamento(despesaId: string): Promise<ConfirmacaoCompras | { erro: string }> {
  const d = await prisma.despesaAgrupada.findUnique({
    where: { id: despesaId },
    include: { fornecedor: { select: { nome: true, documento: true } } },
  });
  if (!d || d.origem !== "compras") return { erro: "despesa do Compras não encontrada." };
  const aviso = montarAvisoPagamento("PENDENTE", d);
  if (!aviso) return { erro: "a despesa ainda está pendente: o aviso sai quando ela é paga ou cancelada." };
  const erros = await validarContraXsd(aviso.xml, "aviso-pagamento-v1.xsd");
  if (erros.length > 0) return { erro: `aviso fora do XSD: ${erros.slice(0, 2).join(" ")}` };
  const id = /id="([^"]+)"/.exec(aviso.xml)![1];
  const corpo = `    <cs:enviarAvisoPagamento>\n${semDeclaracao(aviso.xml)}\n    </cs:enviarAvisoPagamento>`;
  return confirmacao(
    await chamarSoap("compras", "EnviarAvisoPagamento", corpo, {
      chave: `compras:soap:${id}`,
      descricao: `SOAP EnviarAvisoPagamento ${d.referencia} (${id})`,
    })
  );
}

/** Pendencias em aberto com os fornecedores do Compras, pelo SOAP. */
export async function comprasEnviarRespostaPendencias(documento?: string): Promise<ConfirmacaoCompras | { erro: string }> {
  const id = `fin-${Date.now().toString(36)}`;
  const doc = (documento ?? "").replace(/\D/g, "");
  const consulta = `<?xml version="1.0" encoding="UTF-8"?>
<consultaPendencias xmlns="urn:finanweb:pendencias-fornecedor:1.0" versao="1.0" id="${id}">
  <origem>compras</origem>${doc ? `\n  <documento>${doc}</documento>` : ""}
</consultaPendencias>
`;
  const resposta = await responderConsulta(consulta);
  if (!resposta.ok) return { erro: resposta.erro };
  const corpo = `    <cs:enviarRespostaPendencias>\n${semDeclaracao(resposta.xml)}\n    </cs:enviarRespostaPendencias>`;
  return confirmacao(
    await chamarSoap("compras", "EnviarRespostaPendencias", corpo, {
      chave: `compras:soap:${id}`,
      descricao: `SOAP EnviarRespostaPendencias ${id}`,
    })
  );
}

/** Despesas do Compras ja baixadas, para escolher qual aviso mandar. */
export async function despesasComprasBaixadas(limite = 30) {
  const despesas = await prisma.despesaAgrupada.findMany({
    where: { origem: "compras", referencia: { not: null }, NOT: { status: "PENDENTE" } },
    select: { id: true, referencia: true, status: true, valor: true, fornecedor: { select: { nome: true } } },
    orderBy: { dataPagamento: "desc" },
    take: limite * 2,
  });
  return despesas
    .filter((d) => situacaoPagamento(d.status) !== "PENDENTE")
    .slice(0, limite)
    .map((d) => ({ id: d.id, rotulo: `${d.referencia} · ${d.fornecedor.nome} · R$ ${Number(d.valor).toFixed(2)} · ${d.status}` }));
}

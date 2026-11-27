// Partes comuns das rotas da API REST (app/api/v1). Cada rota so diz qual
// contrato usa; o envio e a consulta passam pelo mesmo codigo do socket
// (receberMovimento, responderConsulta), com o JSON traduzido para o XML do
// contrato em lib/integracao/json.ts.
//
// Fica fora do login (o matcher do middleware nao pega /api): os outros setores
// nao tem conta no Finanweb. Quem chama se identifica pela chave do setor
// (lib/integracao/acesso.ts), que tambem conta o rate limit.

import { autorizarSetor, origemDeOutroSetor } from "@/lib/integracao/acesso";
import { carimbo, receberMovimento } from "@/lib/integracao/envios";
import { erroParaJson, type Parametros, type RespostaJson } from "@/lib/integracao/json";
import { listarAvisos } from "@/lib/socket/avisos";
import { responderConsulta } from "@/lib/socket/consultas";

// Os sistemas dos outros grupos podem rodar no navegador (o de Compras roda):
// sem CORS, o navegador bloqueia a chamada. SOAPAction e o cabecalho que os
// clientes SOAP mandam; Authorization (ou X-API-Key) leva a chave do setor.
export const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, SOAPAction, Authorization, X-API-Key",
};

export function json(corpo: unknown, status = 200, cabecalhos: Record<string, string> = {}): Response {
  return Response.json(corpo, { status, headers: { ...CORS, ...cabecalhos } });
}

export function opcoes(): Response {
  return new Response(null, { status: 204, headers: CORS });
}

/**
 * POST de um envio (venda, compra, folha): JSON -> XML do contrato -> mesma
 * caixa de entrada do socket. 202 porque o lancamento so acontece quando
 * alguem do Financeiro aprova.
 */
export async function receberEnvioJson(
  request: Request,
  nome: "venda" | "compra" | "folha",
  paraXml: (corpo: unknown) => string
): Promise<Response> {
  const acesso = await autorizarSetor(request);
  if (!acesso.ok) return json({ ok: false, erro: acesso.erro }, acesso.status, acesso.cabecalhos);
  const { setor, cabecalhos } = acesso;

  let corpo: unknown;
  try {
    corpo = await request.json();
  } catch {
    return json({ ok: false, erro: "O corpo da requisição não é um JSON válido." }, 400, cabecalhos);
  }
  if (corpo === null || typeof corpo !== "object" || Array.isArray(corpo)) {
    return json({ ok: false, erro: "O corpo da requisição tem que ser um objeto JSON." }, 400, cabecalhos);
  }

  // Origem ausente fica para o XSD apontar; origem de outro setor, nao.
  const cabecalho = (corpo as { cabecalho?: { origem?: unknown } }).cabecalho;
  const origem = typeof cabecalho?.origem === "string" ? cabecalho.origem : "";
  const outroSetor = origemDeOutroSetor(origem, setor);
  if (outroSetor) return json({ ok: false, erro: outroSetor }, 403, cabecalhos);

  const recebido = await receberMovimento(paraXml(corpo), {
    remetente: `${setor} (REST)`,
    nomeArquivo: `${nome}-${setor}-${carimbo()}.xml`,
  });
  if (!recebido.ok) {
    return json({ ok: false, erro: erroParaJson(recebido.erro) }, recebido.motivo === "FALHA" ? 503 : 422, cabecalhos);
  }
  // 201 lancado agora, 200 atualizado/repetido (nada novo), 202 na caixa de entrada.
  const status = recebido.situacao === "LANCADO" ? 201 : recebido.situacao === "AGUARDANDO_APROVACAO" ? 202 : 200;
  return json(
    {
      ok: true,
      situacao: recebido.situacao,
      tipo: recebido.tipo,
      mensagem: recebido.mensagem,
      ...(recebido.resumo ?? {}),
    },
    status,
    cabecalhos
  );
}

/**
 * GET de uma consulta: parametros da URL -> XML da consulta -> mesma resposta
 * do socket, devolvida em JSON. Sem `id` na URL, um e gerado; sem `origem`,
 * vale o setor da chave.
 */
export async function consultarJson(
  request: Request,
  montarXml: (p: Parametros, id: string) => string,
  paraJson: (xml: string) => RespostaJson
): Promise<Response> {
  const acesso = await autorizarSetor(request);
  if (!acesso.ok) return json({ ok: false, erro: acesso.erro }, acesso.status, acesso.cabecalhos);
  const { setor, cabecalhos } = acesso;

  const parametros = Object.fromEntries(new URL(request.url).searchParams) as Parametros;
  const outroSetor = origemDeOutroSetor(parametros.origem ?? "", setor);
  if (outroSetor) return json({ ok: false, erro: outroSetor }, 403, cabecalhos);
  parametros.origem = setor;
  const id = parametros.id || `rest-${Date.now().toString(36)}`;

  const resposta = await responderConsulta(montarXml(parametros, id));
  if (!resposta.ok) return json({ ok: false, erro: erroParaJson(resposta.erro) }, 400, cabecalhos);

  // <erro> na resposta (banco fora do ar, dado fora do contrato) segue o
  // contrato, mas nao e um resultado: 503 para quem olha so o status.
  const corpo = paraJson(resposta.xml);
  return json(corpo, corpo.erro === undefined ? 200 : 503, cabecalhos);
}

/**
 * GET dos avisos ja gerados para o setor da chave (pagamento ou recebimento).
 * Pelo socket o aviso chega sozinho; pela API, quem nao fica conectado busca
 * aqui, passando em `desde` o geradoEm do ultimo que ja leu. Cada setor so ve
 * os proprios avisos.
 */
export async function buscarAvisosJson(
  request: Request,
  tipo: "pagamento" | "recebimento",
  paraJson: (xml: string) => Record<string, unknown>
): Promise<Response> {
  const acesso = await autorizarSetor(request);
  if (!acesso.ok) return json({ ok: false, erro: acesso.erro }, acesso.status, acesso.cabecalhos);
  const { setor, cabecalhos } = acesso;

  const parametros = new URL(request.url).searchParams;
  const outroSetor = origemDeOutroSetor(parametros.get("origem") ?? "", setor);
  if (outroSetor) return json({ ok: false, erro: outroSetor }, 403, cabecalhos);

  const desdeTexto = parametros.get("desde");
  const desde = desdeTexto ? new Date(desdeTexto) : undefined;
  if (desde && Number.isNaN(desde.getTime())) {
    return json({ ok: false, erro: "desde tem que ser uma data e hora ISO (ex.: 2026-11-01T00:00:00Z)." }, 400, cabecalhos);
  }

  try {
    const avisos = await listarAvisos(tipo, setor, desde);
    return json(
      { origem: setor, avisos: avisos.map((a) => ({ ...paraJson(a.xml), geradoEm: a.geradoEm.toISOString() })) },
      200,
      cabecalhos
    );
  } catch (erro) {
    console.error(erro);
    return json({ ok: false, erro: "Não foi possível consultar o Financeiro agora. Tente de novo em alguns minutos." }, 503, cabecalhos);
  }
}

// O Financeiro como CLIENTE dos web services SOAP dos outros setores. O
// servico SOAP do proprio Finanweb (lib/integracao/soap.ts) e o outro lado:
// la os setores chamam a gente; aqui a gente chama eles, pelo WSDL de cada um.
//
//   Vendas   VendasWebService  ConsultarSaude, ConsultarPedido, ConsultarStatusPedido
//   RH       ServicoRH         ListarColaboradores, ConsultarStatusColaborador
//   Compras  Compras           EnviarAvisoPagamento, EnviarRespostaPendencias
//
// Tudo SOAP 1.1 document/literal: o envelope leva um soap:Header de controle
// no formato de cada setor (RequestHeader do RH, cs:controle do Compras) e o
// elemento da operacao no soap:Body. Erro volta como soap:Fault.
//
// A chave e a mesma que o setor emitiu para o Financeiro usar na API REST
// dele (CHAVE_SETOR_<SETOR>); CHAVE_SOAP_<SETOR> vale no lugar quando o setor
// der uma credencial so para o SOAP. Nunca no codigo nem no banco.

import { XMLParser } from "fast-xml-parser";
import { registrar, variavelDaChave } from "@/lib/integracao/historico";
import { gerarIdMensagem, NS_SOAP } from "@/lib/integracao/soap";
import { escaparXml } from "@/lib/xml/escape";

export type SetorSoap = "vendas" | "rh" | "compras" | "rh-simulador" | "vendas-simulador";

// Onde o proprio Finanweb esta no ar: o simulador SOAP de RH e Vendas
// (lib/integracao/simulador-soap.ts) roda nele.
const BASE_PROPRIA =
  process.env.SIMULADOR_SOAP_BASE ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");

interface ServicoExterno {
  nome: string;
  wsdl: string;
  url: string;
  ns: string;
  prefixo: string;
  soapAction: (operacao: string) => string;
  cabecalho: (idMensagem: string) => string;
  // Cabecalhos HTTP com a chave. Vendas e RH nao documentaram qual usam no
  // SOAP: vai nos dois formatos que as APIs REST deles aceitam.
  autenticacao: (chave: string) => Record<string, string>;
  // Simulador do proprio Finanweb: nao pede chave.
  semChave?: boolean;
}

function simulador(setor: "rh" | "vendas", operacaoNome: string): ServicoExterno {
  const ns = `urn:finanweb:simulador:${setor}:1.0`;
  return {
    nome: setor === "rh" ? "SimuladorRH" : "SimuladorVendas",
    wsdl: `${BASE_PROPRIA}/api/simulador/${setor}/soap?wsdl`,
    url: `${BASE_PROPRIA}/api/simulador/${setor}/soap`,
    ns,
    prefixo: "sim",
    soapAction: (op) => `${ns}#${op || operacaoNome}`,
    cabecalho: (id) => `<sim:controle><sim:idMensagem>${escaparXml(id)}</sim:idMensagem></sim:controle>`,
    autenticacao: () => ({}),
    semChave: true,
  };
}

const nos = (chave: string) => ({ Authorization: `Bearer ${chave}`, "X-API-Key": chave });

export const SERVICOS_SOAP: Record<SetorSoap, ServicoExterno> = {
  vendas: {
    nome: "VendasWebService",
    wsdl: "https://api-interoperabilidade-production.up.railway.app/api/soap/v1/vendas?wsdl",
    url: process.env.SOAP_URL_VENDAS ?? "https://api-interoperabilidade-production.up.railway.app/api/soap/v1/vendas",
    ns: "urn:interoperabilidade:vendas:soap:v1",
    prefixo: "ven",
    soapAction: (op) => `urn:interoperabilidade:vendas:soap:v1#${op}`,
    cabecalho: () => "",
    autenticacao: nos,
  },
  rh: {
    nome: "ServicoRH",
    wsdl: "https://entrega6interoperabilidade.vercel.app/soap?wsdl",
    url: process.env.SOAP_URL_RH ?? "https://entrega6interoperabilidade.vercel.app/soap",
    ns: "http://sistema-rh.example/soap",
    prefixo: "rh",
    soapAction: (op) => `http://sistema-rh.example/soap/${op}`,
    cabecalho: (id) =>
      `<rh:RequestHeader><rh:correlationId>${escaparXml(id)}</rh:correlationId><rh:clientSystem>finanweb</rh:clientSystem></rh:RequestHeader>`,
    autenticacao: nos,
  },
  compras: {
    nome: "Compras",
    wsdl: "https://compras.cezbyte.com.br/api/soap?wsdl",
    url: process.env.SOAP_URL_COMPRAS ?? "https://compras.cezbyte.com.br/api/soap",
    ns: "urn:compras:servico:1.0",
    prefixo: "cs",
    soapAction: (op) => `urn:compras:servico:1.0#${op}`,
    cabecalho: (id) => `<cs:controle><cs:idMensagem>${escaparXml(id)}</cs:idMensagem></cs:controle>`,
    autenticacao: (chave) => ({ Authorization: `Bearer ${chave}` }),
  },
  "rh-simulador": simulador("rh", "ReceberAvisoPagamento"),
  "vendas-simulador": simulador("vendas", "ReceberAvisoRecebimento"),
};

const TEMPO_MAXIMO_MS = 15_000;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  removeNSPrefix: true,
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
});

export type No = { [nome: string]: unknown };

export interface ChamadaSoap {
  setor: SetorSoap;
  operacao: string;
  url: string;
  soapAction: string;
  idMensagem: string;
  envelope: string;
  status: number | null;
  resposta: string;
  ms: number;
  ok: boolean;
  // faultstring, chave ausente ou falha de rede.
  erro?: string;
  // Elemento de dentro do soap:Body da resposta (sem prefixos).
  corpo?: No;
  cabecalhoResposta?: No;
}

function chaveDoSetor(setor: SetorSoap): { nome: string; valor?: string } {
  const soap = `CHAVE_SOAP_${setor.toUpperCase()}`;
  if (process.env[soap]) return { nome: soap, valor: process.env[soap] };
  const rest = variavelDaChave(setor);
  return { nome: rest, valor: process.env[rest] };
}

/** Envelope SOAP 1.1 da operacao, com o header de controle do setor. */
export function montarEnvelope(setor: SetorSoap, corpo: string, idMensagem: string): string {
  const s = SERVICOS_SOAP[setor];
  const header = s.cabecalho(idMensagem);
  return `<?xml version="1.0" encoding="UTF-8"?>
<soap:Envelope xmlns:soap="${NS_SOAP}" xmlns:${s.prefixo}="${s.ns}">
  <soap:Header>${header}</soap:Header>
  <soap:Body>
${corpo}
  </soap:Body>
</soap:Envelope>
`;
}

/** Le a resposta: corpo, header e Fault. */
export function lerResposta(texto: string): { corpo?: No; cabecalho?: No; fault?: string } {
  try {
    const doc = parser.parse(texto) as No;
    const env = doc.Envelope as No | undefined;
    if (!env) return { fault: "a resposta não é um envelope SOAP" };
    const body = (env.Body ?? {}) as No;
    const cabecalho = typeof env.Header === "object" ? (env.Header as No) : undefined;
    const fault = body.Fault as No | undefined;
    if (fault) return { cabecalho, fault: String(fault.faultstring ?? fault.faultcode ?? "soap:Fault") };
    const [nome] = Object.keys(body).filter((k) => !k.startsWith("@"));
    return { cabecalho, corpo: nome ? ({ [nome]: body[nome] } as No) : {} };
  } catch (erro) {
    return { fault: `resposta ilegível: ${String(erro).slice(0, 200)}` };
  }
}

/**
 * Chama uma operacao. corpo: o elemento da operacao, ja com o prefixo do
 * setor (<ven:ConsultarPedido>...). historico: grava no mesmo historico das
 * entregas REST, com nova tentativa se falhar (so para envios).
 */
export async function chamarSoap(
  setor: SetorSoap,
  operacao: string,
  corpo: string,
  historico?: { chave: string; descricao: string }
): Promise<ChamadaSoap> {
  const s = SERVICOS_SOAP[setor];
  const idMensagem = gerarIdMensagem();
  const envelope = montarEnvelope(setor, corpo, idMensagem);
  const soapAction = s.soapAction(operacao);
  const base = { setor, operacao, url: s.url, soapAction, idMensagem, envelope };
  const chave = chaveDoSetor(setor);
  const inicio = Date.now();

  if (!chave.valor && !s.semChave) {
    return { ...base, status: null, resposta: "", ms: 0, ok: false, erro: `sem ${chave.nome} no ambiente` };
  }

  let status: number | null = null;
  let resposta = "";
  try {
    const r = await fetch(s.url, {
      method: "POST",
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        SOAPAction: `"${soapAction}"`,
        Accept: "text/xml",
        ...s.autenticacao(chave.valor ?? ""),
      },
      body: envelope,
      signal: AbortSignal.timeout(TEMPO_MAXIMO_MS),
    });
    status = r.status;
    resposta = await r.text();
  } catch (erro) {
    resposta = `falha ao chamar: ${String(erro)}`;
  }
  const ms = Date.now() - inicio;

  const lida = status === null ? { fault: resposta } : lerResposta(resposta);
  // Alguns servicos respondem JSON fora do SOAP antes de autenticar.
  const erroJson = status !== null && !lida.corpo && /^\s*\{/.test(resposta) ? resposta.slice(0, 300) : undefined;
  const ok = status !== null && status >= 200 && status < 300 && !lida.fault;
  const chamada: ChamadaSoap = {
    ...base,
    status,
    resposta,
    ms,
    ok,
    erro: ok ? undefined : (erroJson ?? lida.fault ?? `HTTP ${status}`),
    corpo: lida.corpo,
    cabecalhoResposta: lida.cabecalho,
  };

  if (historico) {
    await registrar(
      {
        chave: historico.chave,
        setor,
        descricao: historico.descricao,
        url: s.url,
        contentType: "text/xml; charset=utf-8",
        cabecalhoChave: "Authorization",
        corpo: envelope,
      },
      ok ? { ok: true, status: status!, resposta: resposta.slice(0, 2000) } : { ok: false, status, resposta: (chamada.erro ?? resposta).slice(0, 2000) }
    );
  }
  return chamada;
}

/** Elemento simples <prefixo:nome>valor</prefixo:nome>. */
export function elemento(setor: SetorSoap, nome: string, valor: string | number): string {
  const p = SERVICOS_SOAP[setor].prefixo;
  return `<${p}:${nome}>${escaparXml(String(valor))}</${p}:${nome}>`;
}

/** Corpo da operacao com os parametros na ordem do WSDL. */
export function operacao(setor: SetorSoap, nome: string, filhos: string[] = []): string {
  const p = SERVICOS_SOAP[setor].prefixo;
  return filhos.length === 0 ? `    <${p}:${nome}/>` : `    <${p}:${nome}>${filhos.join("")}</${p}:${nome}>`;
}

// Simulador SOAP de RH e Vendas (lib/integracao/simulador-soap.ts): recebe os
// avisos que o Financeiro manda por SOAP quando o canal do setor e SOAP.
// Publico como o WSDL; nao grava nada.

import { CORS } from "@/lib/integracao/rest";
import { atenderSimulador, ehSetorSimulado, montarWsdlSimulador } from "@/lib/integracao/simulador-soap";

const XML = { ...CORS, "Content-Type": "text/xml; charset=utf-8" };

type Contexto = { params: Promise<{ setor: string }> };

export async function GET(request: Request, { params }: Contexto): Promise<Response> {
  const { setor } = await params;
  if (!ehSetorSimulado(setor)) return new Response("setor sem simulador", { status: 404 });
  const url = new URL(request.url);
  if (url.searchParams.has("wsdl")) return new Response(montarWsdlSimulador(setor, url.origin), { headers: XML });
  return new Response(`Simulador SOAP do ${setor}. WSDL: ${url.origin}/api/simulador/${setor}/soap?wsdl\n`, {
    headers: { ...CORS, "Content-Type": "text/plain; charset=utf-8" },
  });
}

export async function POST(request: Request, { params }: Contexto): Promise<Response> {
  const { setor } = await params;
  if (!ehSetorSimulado(setor)) return new Response("setor sem simulador", { status: 404 });
  const texto = await request.text();
  if (texto.length > 200_000) return new Response("envelope grande demais", { status: 413 });
  const r = await atenderSimulador(setor, texto);
  return new Response(r.xml, { status: r.status, headers: XML });
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS });
}

// Canal da entrega automatica a cada setor: REST (a API do setor, achada no
// registry) ou SOAP (o web service do setor, pelo WSDL dele). Trocado na tela
// Web services; sem escolha gravada, vale REST.
//
// O Compras recebe o aviso no WSDL dele (EnviarAvisoPagamento). Vendas e RH
// publicaram so consultas, sem operacao que receba aviso: em SOAP, o aviso
// deles vai para o simulador SOAP do setor hospedado pelo Finanweb
// (lib/integracao/simulador-soap.ts), que valida e confirma.

import { prisma } from "@/lib/db";
import type { SetorSoap } from "@/lib/integracao/soap-cliente";

export type Canal = "REST" | "SOAP";

// Setor -> servico (como em entregarAoSetor) -> operacao SOAP e o elemento
// que envolve o documento no soap:Body.
export const ENVIOS_SOAP: Record<string, Record<string, { servico: SetorSoap; operacao: string; involucro: string }>> = {
  compras: { "aviso de pagamento": { servico: "compras", operacao: "EnviarAvisoPagamento", involucro: "enviarAvisoPagamento" } },
  rh: { "aviso de pagamento": { servico: "rh-simulador", operacao: "ReceberAvisoPagamento", involucro: "receberAvisoPagamento" } },
  vendas: {
    "aviso de recebimento": { servico: "vendas-simulador", operacao: "ReceberAvisoRecebimento", involucro: "receberAvisoRecebimento" },
  },
};

export interface OpcaoCanal {
  setor: string;
  canal: Canal;
  soapDisponivel: boolean;
  motivo: string;
}

const SETORES: { setor: string; motivoSemSoap: string }[] = [
  { setor: "compras", motivoSemSoap: "SOAP no WSDL do Compras (EnviarAvisoPagamento)." },
  {
    setor: "vendas",
    motivoSemSoap: "SOAP pelo simulador do Vendas no Finanweb: o WSDL do Vendas não tem operação que receba avisos.",
  },
  {
    setor: "rh",
    motivoSemSoap: "SOAP pelo simulador do RH no Finanweb: o WSDL do RH não tem operação que receba avisos. A folha processada segue por REST.",
  },
];

export function soapDisponivel(setor: string): boolean {
  return setor in ENVIOS_SOAP;
}

/** Canal gravado do setor; REST se nao ha escolha, SOAP nao serve ou a tabela nao existe. */
export async function lerCanal(setor: string): Promise<Canal> {
  if (!soapDisponivel(setor)) return "REST";
  try {
    const linha = await prisma.canalEntrega.findUnique({ where: { setor } });
    return linha?.canal === "SOAP" ? "SOAP" : "REST";
  } catch {
    return "REST";
  }
}

export async function definirCanal(setor: string, canal: Canal): Promise<void> {
  if (canal === "SOAP" && !soapDisponivel(setor)) throw new Error(`${setor} não recebe avisos por SOAP.`);
  await prisma.canalEntrega.upsert({ where: { setor }, create: { setor, canal }, update: { canal } });
}

export async function listarCanais(): Promise<OpcaoCanal[]> {
  return Promise.all(
    SETORES.map(async ({ setor, motivoSemSoap }) => ({
      setor,
      canal: await lerCanal(setor),
      soapDisponivel: soapDisponivel(setor),
      motivo: motivoSemSoap,
    }))
  );
}

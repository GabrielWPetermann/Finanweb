// Canal da entrega automatica a cada setor: REST (a API do setor, achada no
// registry) ou SOAP (o web service do setor, pelo WSDL dele). Trocado na tela
// Web services; sem escolha gravada, vale REST.
//
// SOAP so e oferecido onde o WSDL do setor tem uma operacao que recebe a
// mensagem: o Compras tem EnviarAvisoPagamento; Vendas e RH publicaram so
// consultas (e cadastro de pedido/colaborador), entao seguem por REST.

import { prisma } from "@/lib/db";

export type Canal = "REST" | "SOAP";

// Setor -> servico (como em entregarAoSetor) -> operacao SOAP e o elemento
// que envolve o documento no soap:Body.
export const ENVIOS_SOAP: Record<string, Record<string, { operacao: string; involucro: string }>> = {
  compras: { "aviso de pagamento": { operacao: "EnviarAvisoPagamento", involucro: "enviarAvisoPagamento" } },
};

export interface OpcaoCanal {
  setor: string;
  canal: Canal;
  soapDisponivel: boolean;
  motivo: string;
}

const SETORES: { setor: string; motivoSemSoap: string }[] = [
  { setor: "compras", motivoSemSoap: "" },
  { setor: "vendas", motivoSemSoap: "O WSDL do Vendas não tem operação que receba o aviso de recebimento." },
  { setor: "rh", motivoSemSoap: "O WSDL do RH não tem operação que receba o aviso de pagamento nem a folha processada." },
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

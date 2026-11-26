// Simulador SOAP de RH e Vendas, para demonstrar a entrega dos avisos por
// SOAP. Os WSDL reais desses setores so tem consultas, sem operacao que
// receba o aviso; este servico faz o papel do lado deles: recebe o envelope,
// confere o aviso no XSD e responde RECEBIDA. Nao grava nada: quem guarda o
// registro e o historico de entregas do lado do Financeiro.
//
//   POST /api/simulador/rh/soap       ReceberAvisoPagamento
//   POST /api/simulador/vendas/soap   ReceberAvisoRecebimento
//   GET  ...?wsdl                     WSDL do simulador

import { NS_SOAP, extrairCorpo } from "@/lib/integracao/soap";
import { escaparXml } from "@/lib/xml/escape";
import { validarContraXsd, type SchemaXml } from "@/lib/xml/validador";

export type SetorSimulado = "rh" | "vendas";

interface Operacao {
  nome: string;
  involucro: string;
  raiz: string;
  ns: string;
  schema: SchemaXml;
}

export const SIMULADOS: Record<SetorSimulado, Operacao> = {
  rh: {
    nome: "ReceberAvisoPagamento",
    involucro: "receberAvisoPagamento",
    raiz: "avisoPagamento",
    ns: "urn:finanweb:aviso-pagamento:1.0",
    schema: "aviso-pagamento-v1.xsd",
  },
  vendas: {
    nome: "ReceberAvisoRecebimento",
    involucro: "receberAvisoRecebimento",
    raiz: "avisoRecebimento",
    ns: "urn:finanweb:aviso-recebimento:1.0",
    schema: "aviso-recebimento-v1.xsd",
  },
};

export const nsSimulador = (setor: SetorSimulado) => `urn:finanweb:simulador:${setor}:1.0`;

export function ehSetorSimulado(setor: string): setor is SetorSimulado {
  return setor === "rh" || setor === "vendas";
}

function resposta(setor: SetorSimulado, idMensagem: string, corpo: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<soap:Envelope xmlns:soap="${NS_SOAP}" xmlns:sim="${nsSimulador(setor)}">
  <soap:Header><sim:controle><sim:idMensagem>${escaparXml(idMensagem)}</sim:idMensagem><sim:operacao>${SIMULADOS[setor].nome}</sim:operacao><sim:dataHora>${new Date().toISOString()}</sim:dataHora></sim:controle></soap:Header>
  <soap:Body>
${corpo}
  </soap:Body>
</soap:Envelope>
`;
}

function fault(setor: SetorSimulado, idMensagem: string, mensagem: string): { status: number; xml: string } {
  return {
    status: 500,
    xml: resposta(setor, idMensagem, `    <soap:Fault><faultcode>soap:Client</faultcode><faultstring>${escaparXml(mensagem)}</faultstring></soap:Fault>`),
  };
}

export async function atenderSimulador(setor: SetorSimulado, envelope: string): Promise<{ status: number; xml: string }> {
  const op = SIMULADOS[setor];
  const idEco = /<(?:[\w.-]+:)?idMensagem>\s*([^<]{1,64}?)\s*</.exec(envelope)?.[1] ?? `sim-${Date.now().toString(36)}`;

  const corpo = extrairCorpo(envelope);
  if (!corpo.ok) return fault(setor, idEco, corpo.erro);
  const raizCorpo = /<([\w.-]+)\s+xmlns="([^"]+)"/.exec(corpo.xml);
  if (!raizCorpo || raizCorpo[1] !== op.involucro || raizCorpo[2] !== nsSimulador(setor)) {
    return fault(setor, idEco, `operação desconhecida: o simulador do ${setor} recebe <${op.involucro}> (${op.nome}).`);
  }

  // O aviso vai dentro do involucro com o namespace do contrato dele.
  const aviso = new RegExp(`<(?:[\\w.-]+:)?${op.raiz}\\b[\\s\\S]*?</(?:[\\w.-]+:)?${op.raiz}>`).exec(corpo.xml)?.[0];
  if (!aviso) return fault(setor, idEco, `o invólucro não tem <${op.raiz}>.`);
  const documento = `<?xml version="1.0" encoding="UTF-8"?>\n${aviso.includes("xmlns=") ? aviso : aviso.replace(`<${op.raiz}`, `<${op.raiz} xmlns="${op.ns}"`)}\n`;
  const erros = await validarContraXsd(documento, op.schema);
  if (erros.length > 0) return fault(setor, idEco, `aviso fora do XSD: ${erros.slice(0, 2).join(" ")}`);

  const id = /\sid="([^"]+)"/.exec(documento)?.[1] ?? "";
  const referencia = /<referencia>([^<]*)<\/referencia>/.exec(documento)?.[1] ?? "";
  const situacao = /<situacao>([^<]*)<\/situacao>/.exec(documento)?.[1] ?? "";
  return {
    status: 200,
    xml: resposta(
      setor,
      idEco,
      `    <sim:confirmacao>
      <sim:situacao>RECEBIDA</sim:situacao>
      <sim:id>${escaparXml(id)}</sim:id>
      <sim:referencia>${escaparXml(referencia)}</sim:referencia>
      <sim:mensagem>Simulador SOAP do ${setor === "rh" ? "RH" : "Vendas"} (Finanweb): aviso ${escaparXml(situacao)} validado no XSD e recebido.</sim:mensagem>
    </sim:confirmacao>`
    ),
  };
}

export function montarWsdlSimulador(setor: SetorSimulado, origem: string): string {
  const op = SIMULADOS[setor];
  const ns = nsSimulador(setor);
  const nome = setor === "rh" ? "SimuladorRH" : "SimuladorVendas";
  return `<?xml version="1.0" encoding="UTF-8"?>
<wsdl:definitions name="${nome}" targetNamespace="${ns}"
    xmlns:wsdl="http://schemas.xmlsoap.org/wsdl/" xmlns:soap="http://schemas.xmlsoap.org/wsdl/soap/"
    xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:tns="${ns}" xmlns:av="${op.ns}">
  <wsdl:documentation>Simulador SOAP 1.1 do ${setor === "rh" ? "RH" : "Vendas"}, hospedado pelo Finanweb para demonstrar a entrega do ${op.raiz} por SOAP. O WSDL real do setor não tem operação que receba avisos. Contrato do aviso: ${origem}/api/contratos/${op.schema}</wsdl:documentation>
  <wsdl:types>
    <xsd:schema targetNamespace="${ns}" elementFormDefault="qualified">
      <xsd:import namespace="${op.ns}" schemaLocation="${origem}/api/contratos/${op.schema}"/>
      <xsd:element name="controle"><xsd:complexType><xsd:sequence>
        <xsd:element name="idMensagem" type="xsd:string" minOccurs="0"/>
        <xsd:element name="operacao" type="xsd:string" minOccurs="0"/>
        <xsd:element name="dataHora" type="xsd:dateTime" minOccurs="0"/>
      </xsd:sequence></xsd:complexType></xsd:element>
      <xsd:element name="${op.involucro}"><xsd:complexType><xsd:sequence><xsd:element ref="av:${op.raiz}"/></xsd:sequence></xsd:complexType></xsd:element>
      <xsd:element name="confirmacao"><xsd:complexType><xsd:sequence>
        <xsd:element name="situacao" type="xsd:string"/>
        <xsd:element name="id" type="xsd:string"/>
        <xsd:element name="referencia" type="xsd:string"/>
        <xsd:element name="mensagem" type="xsd:string"/>
      </xsd:sequence></xsd:complexType></xsd:element>
    </xsd:schema>
  </wsdl:types>
  <wsdl:message name="Controle"><wsdl:part name="controle" element="tns:controle"/></wsdl:message>
  <wsdl:message name="${op.nome}Entrada"><wsdl:part name="corpo" element="tns:${op.involucro}"/></wsdl:message>
  <wsdl:message name="${op.nome}Saida"><wsdl:part name="corpo" element="tns:confirmacao"/></wsdl:message>
  <wsdl:portType name="${nome}PortType">
    <wsdl:operation name="${op.nome}"><wsdl:input message="tns:${op.nome}Entrada"/><wsdl:output message="tns:${op.nome}Saida"/></wsdl:operation>
  </wsdl:portType>
  <wsdl:binding name="${nome}Binding" type="tns:${nome}PortType">
    <soap:binding style="document" transport="http://schemas.xmlsoap.org/soap/http"/>
    <wsdl:operation name="${op.nome}">
      <soap:operation soapAction="${ns}#${op.nome}" style="document"/>
      <wsdl:input><soap:header message="tns:Controle" part="controle" use="literal"/><soap:body use="literal"/></wsdl:input>
      <wsdl:output><soap:header message="tns:Controle" part="controle" use="literal"/><soap:body use="literal"/></wsdl:output>
    </wsdl:operation>
  </wsdl:binding>
  <wsdl:service name="${nome}">
    <wsdl:port name="${nome}Port" binding="tns:${nome}Binding"><soap:address location="${origem}/api/simulador/${setor}/soap"/></wsdl:port>
  </wsdl:service>
</wsdl:definitions>
`;
}

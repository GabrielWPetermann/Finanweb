import { listarCanais, type OpcaoCanal } from "@/lib/integracao/canal";
import { despesasComprasBaixadas } from "@/lib/integracao/consumo-soap";
import { SERVICOS_SOAP } from "@/lib/integracao/soap-cliente";
import { Canais } from "./canais";
import { CartaoWs } from "./cartao-ws";

// Conferir a folha ou varios pedidos faz uma chamada SOAP por item.
export const maxDuration = 60;
export const dynamic = "force-dynamic";

export default async function WebServicesPage() {
  let despesas: { id: string; rotulo: string }[] = [];
  let canais: OpcaoCanal[] | null = null;
  try {
    canais = await listarCanais();
  } catch (erro) {
    console.error(erro);
  }
  try {
    despesas = await despesasComprasBaixadas();
  } catch (erro) {
    console.error(erro);
  }

  return (
    <div>
      <h1>Web services dos setores</h1>
      <p className="subtitulo">
        O Financeiro como cliente SOAP 1.1: chama os WSDL publicados por Vendas, RH e Compras, com a chave que cada setor
        emitiu. O serviço SOAP do próprio Finanweb, que os setores chamam, fica em <a href="/api/soap?wsdl">/api/soap?wsdl</a>.
      </p>

      <Canais canais={canais} />

      <CartaoWs
        titulo="Vendas · VendasWebService"
        descricao="Antes de dar baixa num recebimento, o Financeiro confere no Vendas a situação do pedido."
        wsdl={SERVICOS_SOAP.vendas.wsdl}
        operacoes={[
          { acao: "vendas-conferir", rotulo: "Conferir recebimentos pendentes" },
          { acao: "vendas-status", rotulo: "ConsultarStatusPedido", campo: { rotulo: "Id do pedido", placeholder: "PED-..." } },
          { acao: "vendas-pedido", rotulo: "ConsultarPedido", campo: { rotulo: "Id do pedido", placeholder: "PED-..." } },
          { acao: "vendas-saude", rotulo: "ConsultarSaude" },
        ]}
      />

      <CartaoWs
        titulo="RH · ServicoRH"
        descricao="Antes de pagar a folha, o Financeiro cruza cada salário pendente com o cadastro do RH pelo CPF: desligado, afastado ou fora do cadastro fica em destaque."
        wsdl={SERVICOS_SOAP.rh.wsdl}
        operacoes={[
          { acao: "rh-conferir", rotulo: "Conferir folha pendente" },
          { acao: "rh-listar", rotulo: "ListarColaboradores" },
          { acao: "rh-status", rotulo: "ConsultarStatusColaborador", campo: { rotulo: "Id do colaborador" } },
        ]}
      />

      <CartaoWs
        titulo="Compras · Compras"
        descricao="O aviso de pagamento e as pendências com os fornecedores vão no soap:Body, dentro do invólucro do Compras. Cada envio entra no histórico de entregas, com nova tentativa se falhar."
        wsdl={SERVICOS_SOAP.compras.wsdl}
        operacoes={[
          {
            acao: "compras-aviso",
            rotulo: "EnviarAvisoPagamento",
            campo: { rotulo: "Despesa paga ou cancelada", opcoes: despesas.map((d) => ({ valor: d.id, rotulo: d.rotulo })) },
          },
          {
            acao: "compras-pendencias",
            rotulo: "EnviarRespostaPendencias",
            campo: { rotulo: "CNPJ do fornecedor", placeholder: "vazio = todos", opcional: true },
          },
        ]}
      />
    </div>
  );
}

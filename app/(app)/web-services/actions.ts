"use server";

import { revalidatePath } from "next/cache";
import { getUsuarioAtual } from "@/lib/auth";
import {
  comprasEnviarAvisoPagamento,
  comprasEnviarRespostaPendencias,
  conferirFolhaNoRh,
  conferirRecebimentosNoVendas,
  idPedidoVendas,
  rhConsultarStatus,
  rhListarColaboradores,
  vendasConsultar,
} from "@/lib/integracao/consumo-soap";
import { definirCanal } from "@/lib/integracao/canal";
import type { ChamadaSoap } from "@/lib/integracao/soap-cliente";

export interface ChamadaTela {
  operacao: string;
  url: string;
  soapAction: string;
  idMensagem: string;
  status: number | null;
  ms: number;
  ok: boolean;
  erro?: string;
  envelope: string;
  resposta: string;
}

export interface ResultadoWs {
  ok: boolean;
  resumo: string;
  chamada?: ChamadaTela;
  tabela?: { colunas: string[]; linhas: string[][]; alertas?: boolean[] };
}

const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function tela(c: ChamadaSoap | undefined): ChamadaTela | undefined {
  if (!c) return undefined;
  return {
    operacao: c.operacao,
    url: c.url,
    soapAction: c.soapAction,
    idMensagem: c.idMensagem,
    status: c.status,
    ms: c.ms,
    ok: c.ok,
    erro: c.erro,
    envelope: c.envelope.length > 8000 ? `${c.envelope.slice(0, 8000)}\n...` : c.envelope,
    resposta: c.resposta.length > 8000 ? `${c.resposta.slice(0, 8000)}\n...` : c.resposta,
  };
}

function falhou(c: ChamadaSoap): ResultadoWs {
  return { ok: false, resumo: c.erro ?? "falhou", chamada: tela(c) };
}

export async function webServiceAction(_anterior: ResultadoWs | null, formData: FormData): Promise<ResultadoWs> {
  const usuario = await getUsuarioAtual();
  if (!usuario) return { ok: false, resumo: "Sessão expirada. Faça login novamente." };
  const acao = String(formData.get("acao") ?? "");
  const campo = String(formData.get("valor") ?? "").trim();

  try {
    switch (acao) {
      case "vendas-saude":
      case "vendas-pedido":
      case "vendas-status": {
        const op = acao === "vendas-saude" ? "ConsultarSaude" : acao === "vendas-pedido" ? "ConsultarPedido" : "ConsultarStatusPedido";
        if (op !== "ConsultarSaude" && !campo) return { ok: false, resumo: "Informe o id do pedido." };
        const r = await vendasConsultar(op, op === "ConsultarSaude" ? undefined : idPedidoVendas(campo));
        if (!r.chamada.ok) return falhou(r.chamada);
        const dados = typeof r.dados === "string" ? r.dados : JSON.stringify(r.dados, null, 2);
        return { ok: true, resumo: `${r.codigo} · ${r.mensagem}${dados && dados !== "null" ? `\n${dados}` : ""}`, chamada: tela(r.chamada) };
      }
      case "vendas-conferir": {
        const { linhas, ultima } = await conferirRecebimentosNoVendas();
        if (linhas.length === 0) return { ok: true, resumo: "Nenhum recebimento pendente vindo do Vendas.", chamada: tela(ultima) };
        const erro = linhas.find((l) => l.erro)?.erro;
        const achados = linhas.filter((l) => l.encontrado).length;
        const sumidos = linhas.filter((l) => !l.encontrado && !l.erro).length;
        return {
          ok: !erro,
          resumo: erro
            ? `O serviço do Vendas falhou e a conferência parou: ${erro}`
            : `${linhas.length} recebimento(s) pendente(s) conferido(s), um ConsultarStatusPedido cada: ${achados} encontrado(s) no Vendas, ${sumidos} não encontrado(s).`,
          chamada: tela(ultima),
          tabela: {
            colunas: ["Referência", "Consultado como", "Cliente", "Valor", "No Financeiro", "No Vendas"],
            linhas: linhas.map((l) => [l.referencia, l.consultadoComo, l.cliente, reais(l.valor), l.statusFinanceiro, l.erro ? "erro" : l.statusVendas]),
            alertas: linhas.map((l) => /CANCEL/i.test(l.statusVendas)),
          },
        };
      }
      case "rh-listar": {
        const r = await rhListarColaboradores();
        if (!r.chamada.ok) return falhou(r.chamada);
        return {
          ok: true,
          resumo: `${r.colaboradores.length} colaborador(es) no cadastro do RH.`,
          chamada: tela(r.chamada),
          tabela: {
            colunas: ["Id", "Nome", "CPF", "Cargo", "Setor", "Status"],
            linhas: r.colaboradores.map((c) => [c.id, c.nome, c.cpf, c.cargo, c.setor, c.status]),
            alertas: r.colaboradores.map((c) => c.status === "DESLIGADO" || c.status === "AFASTADO"),
          },
        };
      }
      case "rh-status": {
        if (!campo) return { ok: false, resumo: "Informe o id do colaborador." };
        const r = await rhConsultarStatus(campo);
        if (!r.chamada.ok) return falhou(r.chamada);
        return { ok: true, resumo: `${campo}: ${r.status || "não encontrado"}${r.mensagem ? ` · ${r.mensagem}` : ""}`, chamada: tela(r.chamada) };
      }
      case "rh-conferir": {
        const r = await conferirFolhaNoRh();
        if (!r.chamada.ok) return falhou(r.chamada);
        const alertas = r.linhas.filter((l) => l.alerta).length;
        return {
          ok: true,
          resumo:
            r.linhas.length === 0
              ? "Nenhum salário pendente para conferir."
              : `${r.linhas.length} salário(s) pendente(s) cruzado(s) com o cadastro do RH pelo CPF: ${alertas} para revisar antes de pagar.`,
          chamada: tela(r.chamada),
          tabela: {
            colunas: ["Folha", "Funcionário", "CPF", "Valor", "No RH"],
            linhas: r.linhas.map((l) => [l.folha, l.nome, l.cpf, reais(l.valor), l.statusRh]),
            alertas: r.linhas.map((l) => l.alerta),
          },
        };
      }
      case "compras-aviso":
      case "compras-pendencias": {
        if (acao === "compras-aviso" && !campo) return { ok: false, resumo: "Escolha uma despesa." };
        const r = acao === "compras-aviso" ? await comprasEnviarAvisoPagamento(campo) : await comprasEnviarRespostaPendencias(campo || undefined);
        revalidatePath("/socket");
        if ("erro" in r) return { ok: false, resumo: r.erro };
        if (!r.chamada.ok) return falhou(r.chamada);
        return { ok: true, resumo: `${r.situacao} · seq ${r.seq} · ${r.mensagem}`, chamada: tela(r.chamada) };
      }
      default:
        return { ok: false, resumo: "Operação desconhecida." };
    }
  } catch (erro) {
    console.error(erro);
    return { ok: false, resumo: `Falha inesperada: ${String(erro).slice(0, 200)}` };
  }
}

/** Troca o canal da entrega automatica de um setor (REST <-> SOAP). */
export async function trocarCanalAction(formData: FormData): Promise<void> {
  const usuario = await getUsuarioAtual();
  if (!usuario) return;
  const setor = String(formData.get("setor") ?? "");
  const canal = formData.get("canal") === "SOAP" ? "SOAP" : "REST";
  try {
    await definirCanal(setor, canal);
  } catch (erro) {
    console.error(erro);
  }
  revalidatePath("/web-services");
}

// Historico das chamadas do Financeiro as APIs dos outros setores, com nova
// tentativa do que falhou. Cada chamada fica em EntregaIntegracao com o
// endereco e o corpo; a chave da mensagem (ex.: o id do aviso) faz o reenvio
// atualizar a mesma linha. Os setores tratam o mesmo id como repetido
// (respondem 200), entao tentar de novo e seguro.
//
// Nada aqui lanca: quem chama ja gravou o que importa (a baixa, o aviso na
// fila do socket), e a entrega por HTTP e um passo a mais.

import { prisma } from "@/lib/db";

const TEMPO_MAXIMO_MS = 8000;
// Depois disso a mensagem fica so no historico, para tentar pelo botao.
export const MAX_TENTATIVAS_AUTOMATICAS = 8;

export interface PedidoEntrega {
  chave: string;
  setor: string;
  descricao: string;
  url: string;
  contentType: string;
  cabecalhoChave: "Authorization" | "X-API-Key";
  corpo: string;
  sucessoNoCorpo?: boolean;
}

export type ResultadoEnvio = { ok: true; status: number; resposta: string } | { ok: false; status: number | null; resposta: string };

/** Nome da variavel com a chave do setor: compras -> CHAVE_SETOR_COMPRAS. */
export function variavelDaChave(setor: string): string {
  return `CHAVE_SETOR_${setor.toUpperCase().replace(/-/g, "_")}`;
}

async function chamar(pedido: PedidoEntrega): Promise<ResultadoEnvio> {
  // O simulador SOAP do proprio Finanweb (rh-simulador, vendas-simulador) nao pede chave.
  const chave = process.env[variavelDaChave(pedido.setor)] ?? (pedido.setor.endsWith("-simulador") ? "simulador" : undefined);
  if (!chave) return { ok: false, status: null, resposta: `sem ${variavelDaChave(pedido.setor)}` };
  try {
    const resposta = await fetch(pedido.url, {
      method: "POST",
      headers: {
        "Content-Type": pedido.contentType,
        Accept: "application/json",
        ...(pedido.cabecalhoChave === "X-API-Key" ? { "X-API-Key": chave } : { Authorization: `Bearer ${chave}` }),
      },
      body: pedido.corpo,
      signal: AbortSignal.timeout(TEMPO_MAXIMO_MS),
    });
    const texto = (await resposta.text()).slice(0, 500);
    // 200 = o setor ja tinha recebido (idempotente), 202 = recebido agora.
    const recusado = pedido.sucessoNoCorpo === true && /"sucesso"\s*:\s*false/.test(texto);
    return resposta.ok && !recusado
      ? { ok: true, status: resposta.status, resposta: texto }
      : { ok: false, status: resposta.status, resposta: texto };
  } catch (erro) {
    return { ok: false, status: null, resposta: `falha ao chamar: ${String(erro)}`.slice(0, 500) };
  }
}

/** Grava uma chamada feita fora daqui (o cliente SOAP) no mesmo historico. */
export async function registrar(pedido: PedidoEntrega, resultado: ResultadoEnvio): Promise<void> {
  try {
    const dados = {
      setor: pedido.setor,
      descricao: pedido.descricao,
      url: pedido.url,
      contentType: pedido.contentType,
      cabecalhoChave: pedido.cabecalhoChave,
      corpo: pedido.corpo,
      sucessoNoCorpo: pedido.sucessoNoCorpo === true,
      ok: resultado.ok,
      status: resultado.status,
      resposta: resultado.resposta,
    };
    await prisma.entregaIntegracao.upsert({
      where: { chave: pedido.chave },
      create: { chave: pedido.chave, ...dados },
      update: { ...dados, tentativas: { increment: 1 } },
    });
  } catch (erro) {
    // Sem a tabela (migration ainda nao aplicada) a entrega segue valendo.
    console.error(`historico de entregas indisponivel: ${String(erro).slice(0, 200)}`);
  }
}

/** Faz a chamada e grava o resultado no historico. */
export async function enviarComHistorico(pedido: PedidoEntrega): Promise<ResultadoEnvio> {
  const resultado = await chamar(pedido);
  await registrar(pedido, resultado);
  console.log(
    `${pedido.descricao} -> ${pedido.setor}: ${resultado.ok ? "entregue" : "não entregue"} (${resultado.status ?? "sem resposta"})`
  );
  return resultado;
}

/**
 * Tenta de novo as entregas que falharam, das mais antigas para as mais
 * novas. automatico: so as que ainda nao passaram do limite de tentativas e
 * falharam ha mais de um minuto (para nao repetir a que acabou de falhar).
 */
export async function reenviarPendentes(limite = 10, automatico = true): Promise<{ tentadas: number; entregues: number }> {
  try {
    const pendentes = await prisma.entregaIntegracao.findMany({
      where: {
        ok: false,
        ...(automatico
          ? { tentativas: { lt: MAX_TENTATIVAS_AUTOMATICAS }, atualizadoEm: { lt: new Date(Date.now() - 60_000) } }
          : {}),
      },
      orderBy: { atualizadoEm: "asc" },
      take: limite,
    });
    let entregues = 0;
    for (const p of pendentes) {
      const resultado = await enviarComHistorico({
        ...p,
        cabecalhoChave: p.cabecalhoChave === "X-API-Key" ? "X-API-Key" : "Authorization",
      });
      if (resultado.ok) entregues++;
    }
    return { tentadas: pendentes.length, entregues };
  } catch (erro) {
    console.error(`nova tentativa indisponivel: ${String(erro).slice(0, 200)}`);
    return { tentadas: 0, entregues: 0 };
  }
}

export interface LinhaEntrega {
  id: string;
  setor: string;
  descricao: string;
  url: string;
  ok: boolean;
  status: number | null;
  resposta: string;
  tentativas: number;
  atualizadoEm: Date;
}

/** Ultimas entregas, para a tela. null se o historico nao existe ainda. */
export async function listarEntregas(limite = 30): Promise<LinhaEntrega[] | null> {
  try {
    return await prisma.entregaIntegracao.findMany({
      select: { id: true, setor: true, descricao: true, url: true, ok: true, status: true, resposta: true, tentativas: true, atualizadoEm: true },
      orderBy: { atualizadoEm: "desc" },
      take: limite,
    });
  } catch {
    return null;
  }
}

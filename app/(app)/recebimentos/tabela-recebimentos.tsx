"use client";

import { useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import {
  cancelarRecebimentosAction,
  confirmarRecebimentosAction,
  editarRecebimentoAction,
  excluirRecebimentoAction,
} from "./actions";
import { SeletorParceiro, type OpcaoParceiro } from "../_components/seletor-parceiro";
import { SeletorStatus } from "../_components/seletor-status";

export interface RecebimentoLinha {
  id: string;
  clienteId: string;
  clienteNome: string;
  categoriaNome: string;
  subtotal: string;
  descontoPercentual: string;
  descontoValor: string;
  frete: string;
  valorTotal: string;
  formaPagamento: string;
  dataPedido: string;
  status: string;
  // Identificador no sistema do setor (V-514, FAT-818); nulo no manual.
  referencia: string | null;
  valorFormatado: string;
  dataFormatada: string;
}

/** Um lote de envio (uma importacao) ou os lancamentos feitos na tela. */
export interface LoteRecebimento {
  chave: string;
  titulo: string;
  detalhe: string;
  // Download do arquivo original, como no Historico.
  arquivo: string | null;
  pedidos: RecebimentoLinha[];
  qtdPendentes: number;
  totalFormatado: string;
  pendenteFormatado: string;
}

const ehPendente = (d: RecebimentoLinha) => d.status.trim().toUpperCase() === "PENDENTE";

function confirmarExclusao(evento: React.FormEvent<HTMLFormElement>) {
  if (!confirm("Excluir este recebimento? Essa ação não pode ser desfeita.")) {
    evento.preventDefault();
  }
}

function BotoesBaixa({ qtd }: { qtd: number }) {
  const { pending } = useFormStatus();
  const vazio = qtd === 0 || pending;
  return (
    <>
      <button type="submit" formAction={confirmarRecebimentosAction} value="CONFIRMADO" disabled={vazio}>
        {pending ? "Gravando..." : `Confirmar (${qtd})`}
      </button>
      <button type="submit" formAction={cancelarRecebimentosAction} value="CANCELADO" className="botao-perigo" disabled={vazio}>
        Cancelar ({qtd})
      </button>
    </>
  );
}

function BlocoLote({
  lote,
  aberto,
  isAdmin,
  onEditar,
}: {
  lote: LoteRecebimento;
  aberto: boolean;
  isAdmin: boolean;
  onEditar: (d: RecebimentoLinha) => void;
}) {
  const pendentes = lote.pedidos.filter(ehPendente);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  // Marcados que ainda estao pendentes (depois de gravar, os baixados saem).
  const escolhidos = pendentes.filter((d) => marcados.has(d.id));
  const todos = pendentes.length > 0 && escolhidos.length === pendentes.length;

  function alternar(id: string) {
    setMarcados((atual) => {
      const novo = new Set(atual);
      if (novo.has(id)) novo.delete(id);
      else novo.add(id);
      return novo;
    });
  }

  function perguntar(evento: React.FormEvent<HTMLFormElement>) {
    const status = (evento.nativeEvent as SubmitEvent).submitter?.getAttribute("value");
    const acao = status === "CANCELADO" ? "Cancelar" : "Marcar como recebidos (CONFIRMADO)";
    const avisos = lote.chave === "manual" ? "" : " O setor de origem recebe o aviso de recebimento de cada um.";
    if (!confirm(`${acao} ${escolhidos.length} recebimento(s) de "${lote.titulo}"?${avisos}`)) {
      evento.preventDefault();
    }
  }

  return (
    <details className="lote" open={aberto}>
      <summary>
        <span className="lote-titulo">{lote.titulo}</span>
        <span className="lote-detalhe">{lote.detalhe}</span>
        <span className="lote-resumo">
          {lote.pedidos.length} {lote.pedidos.length === 1 ? "recebimento" : "recebimentos"} · {lote.totalFormatado}
          {lote.qtdPendentes > 0 && (
            <>
              {" "}
              · <strong>{lote.qtdPendentes} pendente{lote.qtdPendentes === 1 ? "" : "s"}</strong> (
              {lote.pendenteFormatado})
            </>
          )}
        </span>
        {lote.arquivo && (
          <a href={lote.arquivo} className="lote-arquivo">
            Baixar arquivo
          </a>
        )}
      </summary>

      {pendentes.length > 0 && (
        // Os ids marcados vao como campos do form; as acoes so mexem nos que
        // ainda estiverem pendentes.
        <form onSubmit={perguntar} className="lote-acoes">
          {escolhidos.map((d) => (
            <input key={d.id} type="hidden" name="id" value={d.id} />
          ))}
          <span>
            {escolhidos.length === 0
              ? "Marque os pendentes que quer baixar:"
              : `${escolhidos.length} de ${pendentes.length} pendente(s) marcado(s):`}
          </span>
          <BotoesBaixa qtd={escolhidos.length} />
        </form>
      )}

      <table>
        <thead>
          <tr>
            <th className="coluna-marcar">
              {pendentes.length > 0 && (
                <input
                  type="checkbox"
                  aria-label="Marcar todos os pendentes do lote"
                  title="Marcar todos os pendentes"
                  checked={todos}
                  onChange={() => setMarcados(todos ? new Set() : new Set(pendentes.map((d) => d.id)))}
                />
              )}
            </th>
            <th>Referência</th>
            <th>Cliente</th>
            <th>Categoria</th>
            <th>Data</th>
            <th>Forma de pagamento</th>
            <th>Valor total</th>
            <th>Status</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {lote.pedidos.map((d) => (
            <tr key={d.id} className={marcados.has(d.id) && ehPendente(d) ? "linha-marcada" : undefined}>
              <td className="coluna-marcar">
                {ehPendente(d) && (
                  <input
                    type="checkbox"
                    aria-label={`Marcar ${d.referencia ?? d.clienteNome}`}
                    checked={marcados.has(d.id)}
                    onChange={() => alternar(d.id)}
                  />
                )}
              </td>
              <td>{d.referencia ?? "—"}</td>
              <td>{d.clienteNome}</td>
              <td>{d.categoriaNome}</td>
              <td>{d.dataFormatada}</td>
              <td>{d.formaPagamento}</td>
              <td>{d.valorFormatado}</td>
              <td>{d.status}</td>
              <td>
                <div className="linha-acoes">
                  <button type="button" onClick={() => onEditar(d)}>
                    Editar
                  </button>
                  {isAdmin && (
                    <form action={excluirRecebimentoAction} onSubmit={confirmarExclusao}>
                      <input type="hidden" name="id" value={d.id} />
                      <button type="submit" className="botao-perigo">
                        Excluir
                      </button>
                    </form>
                  )}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

export function TabelaRecebimentos({
  lotes,
  loteEscolhido,
  categoriasNomes,
  clientes,
  isAdmin,
}: {
  lotes: LoteRecebimento[];
  // Filtro por um lote: ele aparece aberto.
  loteEscolhido: boolean;
  categoriasNomes: string[];
  clientes: OpcaoParceiro[];
  isAdmin: boolean;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [selecionado, setSelecionado] = useState<RecebimentoLinha | null>(null);

  function abrirEdicao(pedido: RecebimentoLinha) {
    setSelecionado(pedido);
    dialogRef.current?.showModal();
  }

  return (
    <>
      {lotes.length === 0 && <p className="lote-vazio">Nenhum registro encontrado.</p>}
      {lotes.map((lote, indice) => (
        <BlocoLote
          key={lote.chave}
          lote={lote}
          aberto={indice === 0 || loteEscolhido}
          isAdmin={isAdmin}
          onEditar={abrirEdicao}
        />
      ))}

      <dialog ref={dialogRef} className="dialog-registro">
        <form action={editarRecebimentoAction} onSubmit={() => dialogRef.current?.close()}>
          <h3>Editar recebimento</h3>
          <input type="hidden" name="id" value={selecionado?.id ?? ""} />

          <div className="grid-2" key={selecionado?.id}>
            <SeletorParceiro
              label="Cliente"
              campoId="clienteId"
              campoNomeNovo="clienteNovoNome"
              opcoes={clientes}
              valorInicial={selecionado?.clienteId}
              placeholderNovo="Nome do novo cliente"
            />
            <label>
              Categoria
              <input
                type="text"
                name="categoria"
                defaultValue={selecionado?.categoriaNome}
                list="categorias-entrada-dialog"
                required
              />
            </label>
            <label>
              Subtotal
              <input type="text" name="subtotal" defaultValue={selecionado?.subtotal} />
            </label>
            <label>
              Desconto (%)
              <input type="text" name="descontoPercentual" defaultValue={selecionado?.descontoPercentual} />
            </label>
            <label>
              Desconto (R$)
              <input type="text" name="descontoValor" defaultValue={selecionado?.descontoValor} />
            </label>
            <label>
              Frete
              <input type="text" name="frete" defaultValue={selecionado?.frete} />
            </label>
            <label>
              Valor total
              <input type="text" name="valorTotal" defaultValue={selecionado?.valorTotal} required />
            </label>
            <label>
              Forma de pagamento
              <input type="text" name="formaPagamento" defaultValue={selecionado?.formaPagamento} required />
            </label>
            <label>
              Data
              <input type="date" name="dataPedido" defaultValue={selecionado?.dataPedido} required />
            </label>
            <SeletorStatus tipo="recebimento" valorInicial={selecionado?.status} />
          </div>

          <datalist id="categorias-entrada-dialog">
            {categoriasNomes.map((nome) => (
              <option key={nome} value={nome} />
            ))}
          </datalist>

          <div className="dialog-acoes">
            <button type="button" onClick={() => dialogRef.current?.close()}>
              Cancelar
            </button>
            <button type="submit">Salvar</button>
          </div>
        </form>
      </dialog>
    </>
  );
}

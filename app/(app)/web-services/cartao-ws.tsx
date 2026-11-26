"use client";

import { useActionState } from "react";
import { webServiceAction } from "./actions";

export interface OperacaoTela {
  acao: string;
  rotulo: string;
  // Parametro da operacao: texto livre ou escolha numa lista.
  campo?: { rotulo: string; placeholder?: string; opcoes?: { valor: string; rotulo: string }[]; opcional?: boolean };
}

/** Um web service de outro setor: as operacoes que o Financeiro chama e a ultima resposta. */
export function CartaoWs({
  titulo,
  descricao,
  wsdl,
  operacoes,
}: {
  titulo: string;
  descricao: string;
  wsdl: string;
  operacoes: OperacaoTela[];
}) {
  const [resultado, chamar, pending] = useActionState(webServiceAction, null);
  const c = resultado?.chamada;

  return (
    <div className="card ws-cartao">
      <h2>{titulo}</h2>
      <p className="subtitulo">
        {descricao} <a href={wsdl} target="_blank" rel="noreferrer">WSDL</a>
      </p>

      <div className="ws-operacoes">
        {operacoes.map((op) => (
          <form key={op.acao} action={chamar} className="filtros">
            <input type="hidden" name="acao" value={op.acao} />
            {op.campo &&
              (op.campo.opcoes ? (
                <label>
                  {op.campo.rotulo}
                  <select name="valor" required={!op.campo.opcional} defaultValue="">
                    <option value="" disabled={!op.campo.opcional}>
                      {op.campo.opcoes.length === 0 ? "(nenhuma)" : op.campo.opcional ? "todos" : "escolha"}
                    </option>
                    {op.campo.opcoes.map((o) => (
                      <option key={o.valor} value={o.valor}>
                        {o.rotulo}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label>
                  {op.campo.rotulo}
                  <input name="valor" placeholder={op.campo.placeholder} required={!op.campo.opcional} />
                </label>
              ))}
            <button type="submit" disabled={pending}>
              {op.rotulo}
            </button>
          </form>
        ))}
      </div>

      {pending && <p className="subtitulo">Chamando...</p>}
      {resultado && !pending && (
        <div className="ws-resultado">
          <p className={resultado.ok ? "sucesso" : "erro"} style={{ whiteSpace: "pre-wrap" }}>
            {resultado.resumo}
          </p>
          {c && (
            <p className="subtitulo">
              <code>{c.operacao}</code> · HTTP {c.status ?? "sem resposta"} · {c.ms} ms · idMensagem <code>{c.idMensagem}</code>
            </p>
          )}
          {resultado.tabela && resultado.tabela.linhas.length > 0 && (
            <table>
              <thead>
                <tr>
                  {resultado.tabela.colunas.map((col) => (
                    <th key={col}>{col}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {resultado.tabela.linhas.map((linha, i) => (
                  <tr key={i} className={resultado.tabela?.alertas?.[i] ? "texto-negativo" : undefined}>
                    {linha.map((cel, j) => (
                      <td key={j}>{cel}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {c && (
            <>
              <details>
                <summary>Envelope enviado ({c.url})</summary>
                <pre className="ws-xml">{`POST ${c.url}\nSOAPAction: "${c.soapAction}"\n\n${c.envelope}`}</pre>
              </details>
              <details>
                <summary>Resposta recebida</summary>
                <pre className="ws-xml">{c.resposta || c.erro}</pre>
              </details>
            </>
          )}
        </div>
      )}
    </div>
  );
}

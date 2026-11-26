import type { LinhaEntrega } from "@/lib/integracao/historico";
import { tentarEntregasAction } from "./actions";

function quando(data: Date) {
  return data.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "medium" });
}

/** Historico das chamadas as APIs dos outros setores (avisos, folha processada). */
export function Entregas({ linhas }: { linhas: LinhaEntrega[] | null }) {
  if (linhas === null) {
    return <p className="subtitulo">O histórico de entregas aparece depois que a migration dele for aplicada.</p>;
  }
  const falhas = linhas.filter((l) => !l.ok).length;
  return (
    <>
      <div className="lote-acoes recebidos-acoes">
        <span>
          {linhas.length === 0
            ? "Nenhuma entrega ainda."
            : `${linhas.length - falhas} entregue(s), ${falhas} com falha nas últimas ${linhas.length}. As que falham são tentadas de novo na próxima entrega.`}
        </span>
        {falhas > 0 && (
          <form action={tentarEntregasAction}>
            <button type="submit">Tentar de novo as que falharam</button>
          </form>
        )}
      </div>
      {linhas.length > 0 && (
        <table>
          <thead>
            <tr>
              <th>Quando</th>
              <th>Setor</th>
              <th>Mensagem</th>
              <th>Resultado</th>
              <th>Tentativas</th>
            </tr>
          </thead>
          <tbody>
            {linhas.map((l) => (
              <tr key={l.id}>
                <td>{quando(l.atualizadoEm)}</td>
                <td>{l.setor}</td>
                <td>
                  {l.descricao}
                  <br />
                  <small className="subtitulo">{l.url}</small>
                </td>
                <td className={l.ok ? "texto-positivo" : "texto-negativo"} title={l.resposta}>
                  {l.ok ? `entregue (${l.status})` : `falhou (${l.status ?? "sem resposta"})`}
                  {!l.ok && (
                    <>
                      <br />
                      <small>{l.resposta.slice(0, 120)}</small>
                    </>
                  )}
                </td>
                <td>{l.tentativas}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

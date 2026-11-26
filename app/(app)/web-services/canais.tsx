import type { OpcaoCanal } from "@/lib/integracao/canal";
import { trocarCanalAction } from "./actions";

const NOMES: Record<string, string> = { compras: "Compras", vendas: "Vendas", rh: "RH" };
const O_QUE: Record<string, string> = {
  compras: "aviso de pagamento",
  vendas: "aviso de recebimento",
  rh: "aviso de pagamento e folha processada",
};

/** Por onde sai a entrega automatica de cada setor quando um lancamento e baixado. */
export function Canais({ canais }: { canais: OpcaoCanal[] | null }) {
  if (canais === null) {
    return <p className="subtitulo">A escolha de canal aparece depois que a migration dela for aplicada.</p>;
  }
  return (
    <div className="card ws-cartao">
      <h2>Canal da entrega automática</h2>
      <p className="subtitulo">
        Quando um lançamento é baixado, o aviso sai para o setor por este canal. As duas formas usam o mesmo XML do contrato
        e entram no histórico de entregas.
      </p>
      <table>
        <thead>
          <tr>
            <th>Setor</th>
            <th>Mensagem</th>
            <th>Canal</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          {canais.map((c) => (
            <tr key={c.setor}>
              <td>{NOMES[c.setor] ?? c.setor}</td>
              <td>{O_QUE[c.setor]}</td>
              <td>
                <strong>{c.canal}</strong>
              </td>
              <td>
                {c.soapDisponivel ? (
                  <form action={trocarCanalAction} className="ws-canal">
                    <input type="hidden" name="setor" value={c.setor} />
                    <input type="hidden" name="canal" value={c.canal === "SOAP" ? "REST" : "SOAP"} />
                    <button type="submit">{c.canal === "SOAP" ? "Mudar para REST" : "Mudar para SOAP"}</button>
                    <small className="subtitulo"> {c.motivo}</small>
                  </form>
                ) : (
                  <small className="subtitulo">Só REST. {c.motivo}</small>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

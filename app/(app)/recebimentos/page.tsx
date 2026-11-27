import Link from "next/link";
import { prisma } from "@/lib/db";
import { getUsuarioAtual } from "@/lib/auth";
import { criarRecebimentoAction } from "./actions";
import { TabelaRecebimentos, type LoteRecebimento, type RecebimentoLinha } from "./tabela-recebimentos";
import { SeletorParceiro } from "../_components/seletor-parceiro";
import { SeletorStatus } from "../_components/seletor-status";

function formatarMoeda(valor: number) {
  return valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function formatarData(data: Date) {
  return data.toLocaleDateString("pt-BR", { timeZone: "UTC" });
}

function formatarDataHora(data: Date) {
  return data.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
}

function paraInputDate(data: Date) {
  return data.toISOString().slice(0, 10);
}

// Baixar varios recebimentos de um lote manda um aviso por venda (ver actions.ts).
export const maxDuration = 60;

// Valor do filtro para os lancamentos feitos na tela (sem importacao).
const LOTE_MANUAL = "manual";

interface Props {
  searchParams: Promise<{ categoriaId?: string; cliente?: string; inicio?: string; fim?: string; lote?: string }>;
}

export default async function RecebimentosPage({ searchParams }: Props) {
  const { categoriaId, cliente, inicio, fim, lote } = await searchParams;

  const usuario = await getUsuarioAtual();
  const isAdmin = usuario?.role === "ADMIN";

  const [categorias, clientes, importacoes] = await Promise.all([
    prisma.categoria.findMany({ where: { tipo: "ENTRADA", ativo: true }, orderBy: { nome: "asc" } }),
    prisma.parceiro.findMany({ where: { tipo: "CLIENTE", ativo: true }, orderBy: { nome: "asc" } }),
    // Lotes que tem recebimento (vendas, CSV de entrada), do mais novo.
    prisma.importacao.findMany({
      where: { pedidos: { some: {} } },
      select: { id: true, nomeArquivo: true, criadoEm: true },
      orderBy: { criadoEm: "desc" },
      take: 100,
    }),
  ]);

  const pedidos = await prisma.pedidoAgrupado.findMany({
    where: {
      categoriaId: categoriaId || undefined,
      cliente: cliente ? { nome: { contains: cliente, mode: "insensitive" } } : undefined,
      dataPedido: {
        gte: inicio ? new Date(inicio) : undefined,
        lte: fim ? new Date(`${fim}T23:59:59.999Z`) : undefined,
      },
      importacaoId: lote === LOTE_MANUAL ? null : lote || undefined,
    },
    include: {
      categoria: true,
      cliente: true,
      importacao: { select: { nomeArquivo: true, criadoEm: true, usuario: { select: { username: true } } } },
    },
    // O que foi lancado por ultimo primeiro: uma importacao com datas antigas
    // (venda de agosto chegando em outubro) ficava no meio da lista. Nao ha
    // coluna de criacao, mas o id (cuid) comeca pelo timestamp e ordena por ele.
    orderBy: { id: "desc" },
    // Um lote escolhido vem inteiro.
    take: lote ? undefined : 200,
  });

  // Um grupo por lote de envio, na ordem do lancamento mais recente de cada um.
  const grupos = new Map<string, LoteRecebimento & { total: number; pendente: number }>();
  for (const p of pedidos) {
    const chave = p.importacaoId ?? LOTE_MANUAL;
    let grupo = grupos.get(chave);
    if (!grupo) {
      grupo = {
        chave,
        titulo: p.importacao?.nomeArquivo ?? "Lançamentos manuais",
        detalhe: p.importacao
          ? [
              `importado em ${formatarDataHora(p.importacao.criadoEm)} por ${p.importacao.usuario.username}`,
              p.origem ? `origem ${p.origem}` : null,
            ]
              .filter(Boolean)
              .join(" · ")
          : "lançados na tela, sem arquivo",
        arquivo: p.importacaoId ? `/historico/download?id=${p.importacaoId}` : null,
        pedidos: [],
        total: 0,
        pendente: 0,
        qtdPendentes: 0,
        totalFormatado: "",
        pendenteFormatado: "",
      };
      grupos.set(chave, grupo);
    }
    const valor = Number(p.valorTotal);
    grupo.total += valor;
    if (p.status.trim().toUpperCase() === "PENDENTE") {
      grupo.pendente += valor;
      grupo.qtdPendentes++;
    }
    const linha: RecebimentoLinha = {
      id: p.id,
      clienteId: p.clienteId,
      clienteNome: p.cliente.nome,
      categoriaNome: p.categoria.nome,
      subtotal: p.subtotal.toString(),
      descontoPercentual: p.descontoPercentual.toString(),
      descontoValor: p.descontoValor.toString(),
      frete: p.frete.toString(),
      valorTotal: p.valorTotal.toString(),
      formaPagamento: p.formaPagamento,
      dataPedido: paraInputDate(p.dataPedido),
      status: p.status,
      referencia: p.referencia,
      valorFormatado: formatarMoeda(valor),
      dataFormatada: formatarData(p.dataPedido),
    };
    grupo.pedidos.push(linha);
  }
  const lotes: LoteRecebimento[] = [...grupos.values()].map(({ total, pendente, ...grupo }) => ({
    ...grupo,
    totalFormatado: formatarMoeda(total),
    pendenteFormatado: formatarMoeda(pendente),
  }));

  return (
    <div>
      <h1>Recebimentos</h1>

      <form method="get" className="filtros">
        <label>
          Lote
          <select name="lote" defaultValue={lote ?? ""}>
            <option value="">Todos</option>
            <option value={LOTE_MANUAL}>Lançamentos manuais</option>
            {importacoes.map((i) => (
              <option key={i.id} value={i.id}>
                {i.nomeArquivo} ({formatarDataHora(i.criadoEm)})
              </option>
            ))}
          </select>
        </label>
        <label>
          Categoria
          <select name="categoriaId" defaultValue={categoriaId ?? ""}>
            <option value="">Todas</option>
            {categorias.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome}
              </option>
            ))}
          </select>
        </label>
        <label>
          Cliente
          <input type="text" name="cliente" defaultValue={cliente ?? ""} placeholder="Buscar cliente..." />
        </label>
        <label>
          De
          <input type="date" name="inicio" defaultValue={inicio ?? ""} />
        </label>
        <label>
          Até
          <input type="date" name="fim" defaultValue={fim ?? ""} />
        </label>
        <button type="submit">Filtrar</button>
        <Link href="/recebimentos" className="link-button">
          Limpar
        </Link>
      </form>

      <TabelaRecebimentos
        lotes={lotes}
        loteEscolhido={Boolean(lote)}
        categoriasNomes={categorias.map((c) => c.nome)}
        clientes={clientes.map((c) => ({ id: c.id, nome: c.nome }))}
        isAdmin={isAdmin}
      />

      <h2>Novo recebimento</h2>
      <p className="subtitulo">
        Lançamento manual. Para um cliente novo, use &quot;+ Criar novo...&quot; no seletor.
      </p>
      <form action={criarRecebimentoAction} className="card card-formulario">
        <div className="grid-2">
          <SeletorParceiro
            label="Cliente"
            campoId="clienteId"
            campoNomeNovo="clienteNovoNome"
            opcoes={clientes.map((c) => ({ id: c.id, nome: c.nome }))}
            placeholderNovo="Nome do novo cliente"
          />
          <label>
            Categoria
            <input type="text" name="categoria" list="categorias-entrada-novo" required />
          </label>
          <label>
            Valor total
            <input type="text" name="valorTotal" placeholder="1500.00" required />
          </label>
          <label>
            Subtotal (opcional, padrão = valor total)
            <input type="text" name="subtotal" placeholder="1500.00" />
          </label>
          <label>
            Desconto (%)
            <input type="text" name="descontoPercentual" placeholder="0" />
          </label>
          <label>
            Desconto (R$)
            <input type="text" name="descontoValor" placeholder="0.00" />
          </label>
          <label>
            Frete
            <input type="text" name="frete" placeholder="0.00" />
          </label>
          <label>
            Forma de pagamento
            <input type="text" name="formaPagamento" placeholder="Pix, Boleto..." required />
          </label>
          <label>
            Data
            <input type="date" name="dataPedido" required />
          </label>
          <SeletorStatus tipo="recebimento" />
        </div>
        <datalist id="categorias-entrada-novo">
          {categorias.map((c) => (
            <option key={c.id} value={c.nome} />
          ))}
        </datalist>
        <button type="submit">Lançar</button>
      </form>
    </div>
  );
}

-- CreateTable
CREATE TABLE "EntregaIntegracao" (
    "id" TEXT NOT NULL,
    "chave" TEXT NOT NULL,
    "setor" TEXT NOT NULL,
    "descricao" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "cabecalhoChave" TEXT NOT NULL,
    "corpo" TEXT NOT NULL,
    "sucessoNoCorpo" BOOLEAN NOT NULL DEFAULT false,
    "ok" BOOLEAN NOT NULL,
    "status" INTEGER,
    "resposta" TEXT NOT NULL,
    "tentativas" INTEGER NOT NULL DEFAULT 1,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EntregaIntegracao_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EntregaIntegracao_chave_key" ON "EntregaIntegracao"("chave");

-- CreateIndex
CREATE INDEX "EntregaIntegracao_ok_atualizadoEm_idx" ON "EntregaIntegracao"("ok", "atualizadoEm");

-- CreateIndex
CREATE INDEX "EntregaIntegracao_criadoEm_idx" ON "EntregaIntegracao"("criadoEm");

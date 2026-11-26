-- CreateTable
CREATE TABLE "CanalEntrega" (
    "setor" TEXT NOT NULL,
    "canal" TEXT NOT NULL,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CanalEntrega_pkey" PRIMARY KEY ("setor")
);

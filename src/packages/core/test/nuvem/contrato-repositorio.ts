import { describe, expect, it } from "vitest"
import type { RegistroUsoTurno, Repositorio } from "../../src/nuvem/tipos"
import { ErroConflitoVersao, ErroNaoEncontrado, ErroProspectExistente } from "../../src/erros"
import { estadoInicial } from "../../src/maquina-estados"
import type { Comentario } from "../../src/comentarios"
import type { EventoConversa } from "../../src/tipos"
import { novoAlvoDeContrato, novoEmail, novoItemDeContrato, novoSlug } from "./suite-viva"
import type { ContextoReport } from "../../src/reports"

const EM = "2026-10-27T12:00:00.000Z"

function estadoDe(slug: string, nome = "Prospect de contrato") {
  return estadoInicial({ slug, nome, site: null }, EM)
}

function comentario(id: string, texto: string): Comentario {
  return { id, slide: 1, regiao: null, campo: null, texto, criadoEm: EM, enviadoEm: null }
}

/** Suíte compartilhada: roda igual contra a memória e contra o banco. Cada caso usa o próprio slug. */
export function contratoRepositorio(
  nome: string,
  criar: () => Promise<Repositorio>,
  /** Lê `prospects.criado_por`, que o Repositorio não expõe; sem ela, só se confere que a criação aceita o criador. */
  lerCriadoPor?: (repo: Repositorio, slug: string) => Promise<string | null>,
) {
  describe(`contrato do Repositorio: ${nome}`, () => {
    it("cria, lista e confere existência", async () => {
      const repo = await criar()
      const slug = novoSlug()
      expect(await repo.existe(slug)).toBe(false)
      await repo.criarProspect(slug)
      expect(await repo.listarSlugs()).toContain(slug)
      expect(await repo.existe(slug)).toBe(true)
      await expect(repo.criarProspect(slug)).rejects.toBeInstanceOf(ErroProspectExistente)
    })

    it("criar prospect grava o criador (ou null) e recriar um excluído troca o criador", async () => {
      const repo = await criar()
      const com = novoSlug()
      const sem = novoSlug()
      await repo.criarProspect(com, "ana.souza@boomer.com.br")
      await repo.criarProspect(sem)
      if (lerCriadoPor) {
        expect(await lerCriadoPor(repo, com)).toBe("ana.souza@boomer.com.br")
        expect(await lerCriadoPor(repo, sem)).toBeNull()
      }
      await expect(repo.criarProspect(com, "bia@gestaoboomer.com")).rejects.toBeInstanceOf(ErroProspectExistente)
      await repo.excluirProspect(com)
      await repo.criarProspect(com, "bia@gestaoboomer.com")
      if (lerCriadoPor) expect(await lerCriadoPor(repo, com)).toBe("bia@gestaoboomer.com")
      await repo.excluirProspect(com)
      await repo.criarProspect(com)
      if (lerCriadoPor) expect(await lerCriadoPor(repo, com)).toBeNull()
    })

    it("grava, lê e regrava a configuração de modelo; os dois nulos apagam a linha", async () => {
      const repo = await criar()
      const alvo = novoAlvoDeContrato()
      const da = async () => (await repo.lerConfigModelos()).find((l) => l.etapa === "01" && l.alvo === alvo)
      try {
        expect(await da()).toBeUndefined()
        await repo.gravarConfigModelo({ etapa: "01", alvo, modelo: "sonnet", esforco: "low", alteradoPor: "ana@boomer.com.br" })
        const primeira = await da()
        expect(primeira).toMatchObject({ modelo: "sonnet", esforco: "low", alteradoPor: "ana@boomer.com.br" })
        expect(primeira!.alteradoEm).not.toBeNull()
        await repo.gravarConfigModelo({ etapa: "01", alvo, modelo: "opus", esforco: null, alteradoPor: "bia@gestaoboomer.com" })
        expect(await da()).toMatchObject({ modelo: "opus", esforco: null, alteradoPor: "bia@gestaoboomer.com" })
        expect((await repo.lerConfigModelos()).filter((l) => l.alvo === alvo)).toHaveLength(1)
        await repo.gravarConfigModelo({ etapa: "01", alvo, modelo: null, esforco: null, alteradoPor: "bia@gestaoboomer.com" })
        expect(await da()).toBeUndefined()
      } finally {
        await repo.gravarConfigModelo({ etapa: "01", alvo, modelo: null, esforco: null, alteradoPor: "contrato" })
      }
    })

    it("cria, lista por item, resolve, resolve de novo sem mudança e reabre uma nota de skill", async () => {
      const repo = await criar()
      const item = novoItemDeContrato()
      const outro = novoItemDeContrato()
      const primeira = await repo.criarNotaSkill({ item, texto: "Explicar a Curva ABC", autor: "ana@boomer.com.br" })
      const segunda = await repo.criarNotaSkill({ item, texto: "Pedir o relatório antes", autor: "bia@gestaoboomer.com" })
      const deOutro = await repo.criarNotaSkill({ item: outro, texto: "Outra", autor: "ana@boomer.com.br" })
      expect(primeira).toMatchObject({ item, texto: "Explicar a Curva ABC", autor: "ana@boomer.com.br", resolvidaEm: null, resolvidaPor: null })
      expect(typeof primeira.id).toBe("number")
      expect(new Date(primeira.criadaEm).toISOString()).toBe(primeira.criadaEm)
      expect(segunda.id).not.toBe(primeira.id)

      // Mais novas primeiro; o filtro traz só as do item.
      const doItem = await repo.listarNotasSkills(item)
      expect(doItem.map((n) => n.id)).toEqual([segunda.id, primeira.id])
      expect((await repo.listarNotasSkills(outro)).map((n) => n.id)).toEqual([deOutro.id])
      const todas = (await repo.listarNotasSkills()).map((n) => n.id)
      expect(todas).toEqual(expect.arrayContaining([primeira.id, segunda.id, deOutro.id]))

      const resolvida = await repo.marcarNotaSkill(primeira.id, true, "carla@boomer.com.br")
      expect(resolvida).toMatchObject({ id: primeira.id, resolvidaPor: "carla@boomer.com.br" })
      expect(resolvida!.resolvidaEm).not.toBeNull()

      // Resolver de novo, por outra pessoa, devolve a nota sem mexer em quem nem quando resolveu.
      const repetida = await repo.marcarNotaSkill(primeira.id, true, "dora@boomer.com.br")
      expect(repetida).toEqual(resolvida)
      expect((await repo.listarNotasSkills(item)).find((n) => n.id === primeira.id)).toEqual(resolvida)

      const reaberta = await repo.marcarNotaSkill(primeira.id, false, "dora@boomer.com.br")
      expect(reaberta).toMatchObject({ id: primeira.id, resolvidaEm: null, resolvidaPor: null })
      expect((await repo.listarNotasSkills(item)).find((n) => n.id === primeira.id)).toMatchObject({ resolvidaEm: null, resolvidaPor: null })
    })

    it("marcar uma nota de skill que não existe dá null, resolvendo ou reabrindo", async () => {
      const repo = await criar()
      expect(await repo.marcarNotaSkill(2_000_000_000, true, "ana@boomer.com.br")).toBeNull()
      expect(await repo.marcarNotaSkill(2_000_000_000, false, "ana@boomer.com.br")).toBeNull()
    })

    it("lê o dono, troca o dono e não lista nem lê o dono de um excluído", async () => {
      const repo = await criar()
      const dela = novoSlug()
      const sem = novoSlug()
      const excluido = novoSlug()
      await repo.criarProspect(dela, "ana.souza@boomer.com.br")
      await repo.criarProspect(sem)
      await repo.criarProspect(excluido, "bia@gestaoboomer.com")

      expect(await repo.lerDono(dela)).toBe("ana.souza@boomer.com.br")
      expect(await repo.lerDono(sem)).toBeNull()

      await repo.trocarDono(dela, "carla@boomer.com.br")
      expect(await repo.lerDono(dela)).toBe("carla@boomer.com.br")

      await repo.excluirProspect(excluido)
      const donos = await repo.listarDonos()
      expect(donos.get(dela)).toBe("carla@boomer.com.br")
      expect(donos.get(sem)).toBeNull()
      expect(donos.has(sem)).toBe(true)
      expect(donos.has(excluido)).toBe(false)
      await expect(repo.lerDono(excluido)).rejects.toBeInstanceOf(ErroNaoEncontrado)
      await expect(repo.trocarDono(excluido, "x@boomer.com.br")).rejects.toBeInstanceOf(ErroNaoEncontrado)
      await expect(repo.trocarDono(novoSlug(), "x@boomer.com.br")).rejects.toBeInstanceOf(ErroNaoEncontrado)
      await expect(repo.lerDono(novoSlug())).rejects.toBeInstanceOf(ErroNaoEncontrado)
    })

    it("mensagem do analista volta com o autor; sem autor, sem o campo", async () => {
      const repo = await criar()
      const slug = novoSlug()
      await repo.criarProspect(slug)
      const com: EventoConversa = { tipo: "mensagem_analista", texto: "oi", automatica: false, autor: "ana.souza@boomer.com.br", em: EM }
      const sem: EventoConversa = { tipo: "mensagem_analista", texto: "auto", automatica: true, em: EM }
      await repo.anexarConversa(slug, "01", com)
      await repo.anexarConversa(slug, "01", sem)
      const lida = await repo.lerConversa(slug, "01")
      expect(lida).toEqual([com, sem])
      expect(lida[1]).not.toHaveProperty("autor")
    })

    it("estado começa nulo e grava com versão", async () => {
      const repo = await criar()
      const slug = novoSlug()
      await repo.criarProspect(slug)
      expect(await repo.lerEstado(slug)).toBeNull()
      const e = estadoDe(slug)
      expect(await repo.gravarEstado(slug, e, 0)).toBe(1)
      expect(await repo.lerEstado(slug)).toEqual({ estado: e, versao: 1 })
    })

    it("gravar com versão velha falha sem sobrescrever", async () => {
      const repo = await criar()
      const slug = novoSlug()
      await repo.criarProspect(slug)
      const e = estadoDe(slug)
      await repo.gravarEstado(slug, e, 0)
      const e2 = estadoDe(slug, "Outro nome")
      await expect(repo.gravarEstado(slug, e2, 0)).rejects.toBeInstanceOf(ErroConflitoVersao)
      expect(await repo.lerEstado(slug)).toEqual({ estado: e, versao: 1 })
    })

    it("excluir tira da lista e de existe", async () => {
      const repo = await criar()
      const slug = novoSlug()
      await repo.criarProspect(slug)
      await repo.excluirProspect(slug)
      expect(await repo.listarSlugs()).not.toContain(slug)
      expect(await repo.existe(slug)).toBe(false)
      await expect(repo.excluirProspect(novoSlug())).rejects.toBeInstanceOf(
        ErroNaoEncontrado,
      )
    })

    it("criar um slug excluído recomeça do zero; criar um ativo continua falhando", async () => {
      const repo = await criar()
      const slug = novoSlug()
      await repo.criarProspect(slug)
      await repo.gravarEstado(slug, estadoDe(slug), 0)
      await repo.anexarConversa(slug, "01", { tipo: "turno_inicio", em: EM })
      await repo.gravarComentarios(slug, "apresentacao", [comentario("c1", "velho")])
      await repo.marcarSincronizacao(slug, true)
      await expect(repo.criarProspect(slug)).rejects.toBeInstanceOf(ErroProspectExistente)

      await repo.excluirProspect(slug)
      await repo.criarProspect(slug)

      expect(await repo.listarSlugs()).toContain(slug)
      expect(await repo.existe(slug)).toBe(true)
      expect(await repo.lerEstado(slug)).toBeNull()
      expect(await repo.lerConversa(slug, "01")).toEqual([])
      expect(await repo.lerComentarios(slug, "apresentacao")).toEqual([])
      // A versão volta a zero: gravar com 0 passa.
      expect(await repo.gravarEstado(slug, estadoDe(slug, "Novo"), 0)).toBe(1)
      await expect(repo.criarProspect(slug)).rejects.toBeInstanceOf(ErroProspectExistente)
    })

    it("conversa volta na ordem e separada por etapa", async () => {
      const repo = await criar()
      const slug = novoSlug()
      await repo.criarProspect(slug)
      const a: EventoConversa = { tipo: "turno_inicio", em: EM }
      const b: EventoConversa = { tipo: "texto_agente", texto: "olá", em: EM }
      const c: EventoConversa = { tipo: "turno_fim", status: "ok", detalhe: null, em: EM }
      const outra: EventoConversa = { tipo: "texto_agente", texto: "outra etapa", em: EM }
      await repo.anexarConversa(slug, "01", a)
      await repo.anexarConversa(slug, "02", outra)
      await repo.anexarConversa(slug, "01", b)
      await repo.anexarConversa(slug, "01", c)
      expect(await repo.lerConversa(slug, "01")).toEqual([a, b, c])
      expect(await repo.lerConversa(slug, "02")).toEqual([outra])
      expect(await repo.lerConversa(slug, "03")).toEqual([])
    })

    it("comentários: vazio, grava, substitui", async () => {
      const repo = await criar()
      const slug = novoSlug()
      await repo.criarProspect(slug)
      expect(await repo.lerComentarios(slug, "apresentacao")).toEqual([])
      const um = [comentario("c1", "primeiro"), comentario("c2", "segundo")]
      await repo.gravarComentarios(slug, "apresentacao", um)
      expect(await repo.lerComentarios(slug, "apresentacao")).toEqual(um)
      const dois = [comentario("c3", "só este")]
      await repo.gravarComentarios(slug, "apresentacao", dois)
      expect(await repo.lerComentarios(slug, "apresentacao")).toEqual(dois)
      expect(await repo.lerComentarios(slug, "roteiro")).toEqual([])
    })

    it("limpa conversas e comentários só do slug pedido, sem apagar o prospect", async () => {
      const repo = await criar()
      const slug = novoSlug()
      const outro = novoSlug()
      await repo.criarProspect(slug)
      await repo.criarProspect(outro)
      const evento: EventoConversa = { tipo: "texto_agente", texto: "olá", em: EM }
      await repo.anexarConversa(slug, "01", evento)
      await repo.anexarConversa(slug, "03", evento)
      await repo.gravarComentarios(slug, "apresentacao", [comentario("c1", "um")])
      await repo.anexarConversa(outro, "01", evento)
      await repo.gravarComentarios(outro, "apresentacao", [comentario("c2", "dois")])

      await repo.limparConversasEComentarios(slug)

      expect(await repo.lerConversa(slug, "01")).toEqual([])
      expect(await repo.lerConversa(slug, "03")).toEqual([])
      expect(await repo.lerComentarios(slug, "apresentacao")).toEqual([])
      expect(await repo.existe(slug)).toBe(true)
      expect(await repo.lerConversa(outro, "01")).toEqual([evento])
      expect(await repo.lerComentarios(outro, "apresentacao")).toEqual([comentario("c2", "dois")])
      // Limpar de novo, sem nada a limpar, não falha.
      await expect(repo.limparConversasEComentarios(slug)).resolves.toBeUndefined()
    })

    it("registra uso e marca sincronização", async () => {
      const repo = await criar()
      const slug = novoSlug()
      await repo.criarProspect(slug)
      await expect(
        repo.registrarUso({
          slug,
          etapa: "01",
          autor: null,
          sessao: null,
          custoUsd: 0.12,
          custoTurnoUsd: 0.12,
          modelos: null,
          modelosAcumulado: null,
          esforco: null,
          tokensEntrada: 1000,
          tokensSaida: 200,
          inicio: EM,
          fim: EM,
          status: "ok",
        }),
      ).resolves.toBeUndefined()
      await expect(repo.marcarSincronizacao(slug, true)).resolves.toBeUndefined()
      await expect(repo.marcarSincronizacao(slug, false)).resolves.toBeUndefined()
    })

    describe("custo por turno e presença", () => {
      const T1 = "2026-10-27T12:00:00.000Z"
      const T2 = "2026-10-27T12:05:00.000Z"

      function turno(slug: string, parcial: Partial<RegistroUsoTurno>): RegistroUsoTurno {
        return {
          slug,
          etapa: "03",
          autor: "ana@x.com",
          sessao: "s1",
          custoUsd: 0.3,
          custoTurnoUsd: 0.3,
          modelos: { opus: 0.3 },
          modelosAcumulado: { opus: 0.3 },
          esforco: null,
          tokensEntrada: 10,
          tokensSaida: 2,
          inicio: T1,
          fim: T1,
          status: "ok",
          ...parcial,
        }
      }

      it("ultimoUsoDaSessao devolve o último acumulado da sessão, por fim", async () => {
        const repo = await criar()
        const slug = novoSlug()
        await repo.criarProspect(slug)
        expect(await repo.ultimoUsoDaSessao(slug, "s1")).toBeNull()
        // Gravado fora de ordem: vale o de maior `fim`, não o último inserido.
        await repo.registrarUso(
          turno(slug, { custoUsd: 0.5, custoTurnoUsd: 0.2, modelos: { opus: 0.2 }, modelosAcumulado: { opus: 0.5 }, fim: T2 }),
        )
        await repo.registrarUso(turno(slug, { fim: T1 }))
        await repo.registrarUso(turno(slug, { sessao: "s2", custoUsd: 9, custoTurnoUsd: 9, fim: T2 }))
        expect(await repo.ultimoUsoDaSessao(slug, "s1")).toEqual({ custoUsd: 0.5, modelos: { opus: 0.5 } })
        expect(await repo.ultimoUsoDaSessao(slug, "inexistente")).toBeNull()
      })

      it("ultimoUsoAntigo devolve o acumulado da linha antiga mais recente da etapa, sem modelos", async () => {
        const repo = await criar()
        const slug = novoSlug()
        await repo.criarProspect(slug)
        const antiga = (parcial: Partial<RegistroUsoTurno>) =>
          turno(slug, { sessao: null, custoTurnoUsd: null, modelos: null, modelosAcumulado: null, ...parcial })
        expect(await repo.ultimoUsoAntigo(slug, "03")).toBeNull()
        // Gravado fora de ordem: vale o de maior `fim`.
        await repo.registrarUso(antiga({ custoUsd: 0.6, fim: T2 }))
        await repo.registrarUso(antiga({ custoUsd: 0.2, fim: T1 }))
        // Linhas novas (com sessão, ou sem sessão mas com custo do turno) e de outra etapa ou prospect não contam.
        await repo.registrarUso(turno(slug, { custoUsd: 9, custoTurnoUsd: 9, fim: T2 }))
        await repo.registrarUso(antiga({ custoUsd: 8, custoTurnoUsd: 8, fim: T2 }))
        await repo.registrarUso(antiga({ etapa: "04", custoUsd: 7, fim: T2 }))
        expect(await repo.ultimoUsoAntigo(slug, "03")).toEqual({ custoUsd: 0.6, modelos: null })
        expect(await repo.ultimoUsoAntigo(slug, "04")).toEqual({ custoUsd: 7, modelos: null })
        expect(await repo.ultimoUsoAntigo(slug, "05")).toBeNull()
      })

      it("ultimoUsoDaSessao ignora turno sem custo (interrompido)", async () => {
        const repo = await criar()
        const slug = novoSlug()
        await repo.criarProspect(slug)
        const semCusto = { custoUsd: null, custoTurnoUsd: null, modelos: null, modelosAcumulado: null, status: "interrompido" as const }
        await repo.registrarUso(turno(slug, { ...semCusto, fim: T2 }))
        expect(await repo.ultimoUsoDaSessao(slug, "s1")).toBeNull()
        await repo.registrarUso(turno(slug, { fim: T1 }))
        expect(await repo.ultimoUsoDaSessao(slug, "s1")).toEqual({ custoUsd: 0.3, modelos: { opus: 0.3 } })
      })

      it("ultimoUsoDaSessao e ultimoUsoAntigo ignoram custo zerado", async () => {
        const repo = await criar()
        const slug = novoSlug()
        await repo.criarProspect(slug)
        const zerada = { custoUsd: 0, custoTurnoUsd: 0, modelos: {}, modelosAcumulado: {}, status: "erro" as const }
        const antiga = (parcial: Partial<RegistroUsoTurno>) =>
          turno(slug, { sessao: null, custoTurnoUsd: null, modelos: null, modelosAcumulado: null, ...parcial })
        await repo.registrarUso(turno(slug, { fim: T1 }))
        await repo.registrarUso(turno(slug, { ...zerada, fim: T2 }))
        await repo.registrarUso(antiga({ custoUsd: 0.6, fim: T1 }))
        await repo.registrarUso(antiga({ custoUsd: 0, fim: T2 }))
        expect(await repo.ultimoUsoDaSessao(slug, "s1")).toEqual({ custoUsd: 0.3, modelos: { opus: 0.3 } })
        expect(await repo.ultimoUsoAntigo(slug, "03")).toEqual({ custoUsd: 0.6, modelos: null })
      })

      it("ultimoUsoAntigo ignora linha sem custo", async () => {
        const repo = await criar()
        const slug = novoSlug()
        await repo.criarProspect(slug)
        const antiga = (parcial: Partial<RegistroUsoTurno>) =>
          turno(slug, { sessao: null, custoTurnoUsd: null, modelos: null, modelosAcumulado: null, ...parcial })
        await repo.registrarUso(antiga({ custoUsd: 0.6, fim: T1 }))
        await repo.registrarUso(antiga({ custoUsd: null, status: "interrompido", fim: T2 }))
        expect(await repo.ultimoUsoAntigo(slug, "03")).toEqual({ custoUsd: 0.6, modelos: null })
      })

      it("listarUsos sem slug usa os ativos informados, sem consultá-los de novo", async () => {
        const repo = await criar()
        const a = novoSlug()
        const b = novoSlug()
        await repo.criarProspect(a)
        await repo.criarProspect(b)
        await repo.registrarUso(turno(a, {}))
        await repo.registrarUso(turno(b, {}))
        await repo.registrarPresenca({ slug: a, email: "ana@x.com", etapa: "03", visivel: true, segundosSemInteracao: 1 })
        await repo.registrarPresenca({ slug: b, email: "ana@x.com", etapa: "03", visivel: true, segundosSemInteracao: 1 })
        expect((await repo.listarUsos(undefined, new Set([a]))).map((u) => u.slug)).toEqual([a])
        expect((await repo.listarPresencas(undefined, new Set([b]))).map((p) => p.slug)).toEqual([b])
      })

      it("listarUsos traz as colunas novas, por slug", async () => {
        const repo = await criar()
        const slug = novoSlug()
        await repo.criarProspect(slug)
        await repo.registrarUso(turno(slug, { custoUsd: 0.5, custoTurnoUsd: 0.2, modelos: { opus: 0.2 }, fim: T2 }))
        await repo.registrarUso(turno(slug, { sessao: null, custoUsd: null, custoTurnoUsd: null, modelos: null }))
        const usos = await repo.listarUsos(slug)
        expect(usos).toHaveLength(2)
        expect(usos).toContainEqual({
          slug,
          etapa: "03",
          autor: "ana@x.com",
          sessao: "s1",
          custoUsd: 0.5,
          custoTurnoUsd: 0.2,
          modelos: { opus: 0.2 },
          inicio: T1,
          fim: T2,
        })
        expect(usos).toContainEqual(expect.objectContaining({ sessao: null, custoUsd: null, custoTurnoUsd: null, modelos: null }))
      })

      it("registrarPresenca seguido de listarPresencas(slug) devolve em ordem", async () => {
        const repo = await criar()
        const slug = novoSlug()
        await repo.criarProspect(slug)
        await repo.registrarPresenca({ slug, email: "ana@x.com", etapa: "03", visivel: true, segundosSemInteracao: 3 })
        await repo.registrarPresenca({ slug, email: "bia@x.com", etapa: "04", visivel: false, segundosSemInteracao: 70 })
        const lista = await repo.listarPresencas(slug)
        expect(lista.map((p) => [p.email, p.etapa, p.visivel, p.segundosSemInteracao])).toEqual([
          ["ana@x.com", "03", true, 3],
          ["bia@x.com", "04", false, 70],
        ])
        expect(lista.every((p) => typeof p.em === "string" && !Number.isNaN(Date.parse(p.em)))).toBe(true)
        expect([...lista].sort((a, b) => Date.parse(a.em) - Date.parse(b.em))).toEqual(lista)
      })

      it("prospect excluído não aparece nas listas gerais de uso e presença", async () => {
        const repo = await criar()
        const ativo = novoSlug()
        const excluido = novoSlug()
        await repo.criarProspect(ativo)
        await repo.criarProspect(excluido)
        for (const slug of [ativo, excluido]) {
          await repo.registrarUso(turno(slug, {}))
          await repo.registrarPresenca({ slug, email: "ana@x.com", etapa: "03", visivel: true, segundosSemInteracao: 0 })
        }
        await repo.excluirProspect(excluido)
        const usos = (await repo.listarUsos()).map((u) => u.slug)
        const presencas = (await repo.listarPresencas()).map((p) => p.slug)
        expect(usos).toContain(ativo)
        expect(usos).not.toContain(excluido)
        expect(presencas).toContain(ativo)
        expect(presencas).not.toContain(excluido)
      })

      it("recriar um prospect excluído apaga o uso e a presença do antigo", async () => {
        const repo = await criar()
        const slug = novoSlug()
        await repo.criarProspect(slug)
        await repo.registrarUso(turno(slug, {}))
        await repo.registrarPresenca({ slug, email: "ana@x.com", etapa: "03", visivel: true, segundosSemInteracao: 0 })
        await repo.excluirProspect(slug)
        await repo.criarProspect(slug)
        expect(await repo.listarUsos(slug)).toEqual([])
        expect(await repo.listarPresencas(slug)).toEqual([])
      })
    })
    it("cria, lista com filtro, lê, atualiza e apaga um report", async () => {
      const repo = await criar()
      const autor = novoEmail()
      const contexto: ContextoReport = { url: "/prospects/acme?x=1", prospect: "acme", navegador: "UA", tela: { largura: 1440, altura: 900 } }
      const bug = await repo.criarReport({ tipo: "bug", comentario: "Botão não salva", contexto, autor })
      const melhoria = await repo.criarReport({ tipo: "melhoria", comentario: "Atalho", contexto: { ...contexto, prospect: null, tela: null }, autor })
      const meus = (lista: { id: number }[]) => lista.map((r) => r.id).filter((id) => id === bug.id || id === melhoria.id)
      try {
        expect(bug).toMatchObject({ tipo: "bug", comentario: "Botão não salva", contexto, autor, status: "aberto", imagens: [], notaAdmin: null, atualizadoEm: null, atualizadoPor: null })
        expect(new Date(bug.criadoEm).toISOString()).toBe(bug.criadoEm)
        expect(meus(await repo.listarReports())).toEqual([melhoria.id, bug.id])
        expect(meus(await repo.listarReports({ tipo: "bug" }))).toEqual([bug.id])
        expect(meus(await repo.listarReports({ status: ["aberto", "em_andamento"] }))).toEqual([melhoria.id, bug.id])
        expect(meus(await repo.listarReports({ status: ["resolvido"] }))).toEqual([])

        await repo.definirImagensReport(bug.id, [`${bug.id}/0.png`])
        expect((await repo.lerReport(bug.id))!.imagens).toEqual([`${bug.id}/0.png`])

        const atualizado = await repo.atualizarReport(bug.id, { status: "resolvido", notaAdmin: "feito" }, "carla@boomer.com.br")
        expect(atualizado).toMatchObject({ status: "resolvido", notaAdmin: "feito", atualizadoPor: "carla@boomer.com.br" })
        expect(atualizado!.atualizadoEm).not.toBeNull()
        const soNota = await repo.atualizarReport(bug.id, { notaAdmin: null }, "dora@boomer.com.br")
        expect(soNota).toMatchObject({ status: "resolvido", notaAdmin: null, atualizadoPor: "dora@boomer.com.br" })
        expect(await repo.atualizarReport(999999999, { status: "resolvido" }, "x")).toBeNull()
        expect(await repo.lerReport(999999999)).toBeNull()
      } finally {
        await repo.apagarReport(bug.id)
        await repo.apagarReport(melhoria.id)
      }
      expect(await repo.lerReport(bug.id)).toBeNull()
    })
  })
}

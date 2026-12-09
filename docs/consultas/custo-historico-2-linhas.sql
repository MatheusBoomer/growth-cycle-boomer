-- Conferência do histórico de custos: LINHA POR LINHA (só as linhas cujo valor mudaria).
-- Só lê o banco (um único SELECT). Rode no editor SQL do Supabase.
-- Para ver todas as linhas de um projeto, troque o "where" do fim por: where c.slug = 'maria-sublime'
with linhas as (
  select
    u.id, u.slug, u.etapa, u.inicio, u.fim, u.status, u.sessao, u.custo_usd, u.custo_turno_usd,
    -- último turno anterior da mesma conversa com custo maior que zero (a regra nova do app)
    (select a.custo_usd from planejamento.uso_turnos a
      where a.slug = u.slug and a.sessao = u.sessao and a.custo_usd > 0
        and (a.fim < u.fim or (a.fim = u.fim and a.id < u.id))
      order by a.fim desc, a.id desc limit 1) as anterior_valido,
    -- turno imediatamente anterior da mesma conversa, com ou sem custo (para explicar a diferença)
    (select a.id from planejamento.uso_turnos a
      where a.slug = u.slug and a.sessao = u.sessao
        and (a.fim < u.fim or (a.fim = u.fim and a.id < u.id))
      order by a.fim desc, a.id desc limit 1) as id_anterior
  from planejamento.uso_turnos u
),
corrigidas as (
  select
    linhas.*,
    case
      when custo_turno_usd is null or custo_usd is null or anterior_valido is null then custo_turno_usd
      when custo_usd < anterior_valido then custo_usd
      else round(custo_usd - anterior_valido, 4)
    end as custo_corrigido
  from linhas
)
select
  c.slug, c.etapa, c.id, c.inicio, c.status,
  c.custo_usd as acumulado_da_conversa,
  c.custo_turno_usd as custo_atual,
  c.custo_corrigido,
  round(c.custo_turno_usd - c.custo_corrigido, 4) as cobrado_a_mais,
  case
    when c.custo_turno_usd = c.custo_corrigido then ''
    when p.custo_usd is null then 'turno anterior sem custo (interrompido)'
    when p.custo_usd = 0 then 'turno anterior com custo zero (queda)'
    else 'outro motivo (ex.: falha ao ler o anterior): conferir'
  end as motivo
from corrigidas c
left join planejamento.uso_turnos p on p.id = c.id_anterior
where c.custo_turno_usd <> c.custo_corrigido
order by c.slug, c.inicio, c.id;

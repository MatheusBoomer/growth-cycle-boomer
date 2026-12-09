-- Conferência do histórico de custos: RESUMO por projeto e etapa.
-- Só lê o banco (um único SELECT). Rode no editor SQL do Supabase.
--
-- total_no_painel   o que o app mostra hoje
-- total_corrigido   o que mostraria com a regra do PR #28
-- acumulado_do_sdk  conferência independente: o maior acumulado de cada conversa. Deve bater com o corrigido;
--                   se não bater, essa etapa precisa ser olhada linha a linha antes de qualquer alteração.
--                   Exceção: etapa com conversa começada antes do custo por turno pode divergir mesmo estando certa.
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
,
novas as (
  select slug, etapa,
         sum(coalesce(custo_turno_usd, 0)) as atual,
         sum(coalesce(custo_corrigido, 0)) as corrigido
  from corrigidas
  where sessao is not null or custo_turno_usd is not null
  group by slug, etapa
),
-- linhas de antes do custo por turno: o painel usa o maior acumulado da etapa
antigas as (
  select slug, etapa, max(coalesce(custo_usd, 0)) as valor
  from corrigidas
  where sessao is null and custo_turno_usd is null
  group by slug, etapa
),
conversas as (
  select slug, etapa, sessao, max(coalesce(custo_usd, 0)) as maior
  from corrigidas
  where sessao is not null
  group by slug, etapa, sessao
),
sdk as (
  select slug, etapa, sum(maior) as valor from conversas group by slug, etapa
),
etapas as (
  select distinct slug, etapa from corrigidas
),
por_etapa as (
  select e.slug, e.etapa,
         coalesce(n.atual, 0) + coalesce(a.valor, 0) as total_no_painel,
         coalesce(n.corrigido, 0) + coalesce(a.valor, 0) as total_corrigido,
         coalesce(s.valor, 0) + coalesce(a.valor, 0) as acumulado_do_sdk
  from etapas e
  left join novas n on n.slug = e.slug and n.etapa = e.etapa
  left join antigas a on a.slug = e.slug and a.etapa = e.etapa
  left join sdk s on s.slug = e.slug and s.etapa = e.etapa
),
tudo as (
  select slug, etapa, total_no_painel, total_corrigido, acumulado_do_sdk from por_etapa
  union all
  select slug, 'TOTAL', sum(total_no_painel), sum(total_corrigido), sum(acumulado_do_sdk) from por_etapa group by slug
)
select slug, etapa,
       round(total_no_painel, 2) as total_no_painel,
       round(total_corrigido, 2) as total_corrigido,
       round(total_no_painel - total_corrigido, 2) as cobrado_a_mais,
       round(acumulado_do_sdk, 2) as acumulado_do_sdk
from tudo
order by slug, etapa;

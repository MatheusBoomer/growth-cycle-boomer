-- ACERTO do histórico de custos. ALTERA DADOS: só rodar depois de conferir os arquivos 1 e 2.
-- Mexe apenas em planejamento.uso_turnos (colunas custo_turno_usd e modelos) e só nas linhas cujo valor muda.
-- Antes, copia a tabela inteira para planejamento.uso_turnos_antes_do_acerto (fechada para o público).
-- Tudo numa transação: se algo falhar, nada muda. Para desfazer, use o arquivo 4.
begin;

-- Falha de propósito se a cópia já existir: protege a cópia original de um segundo acerto.
create table planejamento.uso_turnos_antes_do_acerto as table planejamento.uso_turnos;
alter table planejamento.uso_turnos_antes_do_acerto enable row level security;
revoke all on planejamento.uso_turnos_antes_do_acerto from public, anon, authenticated;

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
alteradas as (
  select
    c.id,
    c.custo_corrigido,
    -- a divisão por modelo segue a mesma regra, chave a chave, contra o mesmo turno anterior
    case when u.modelos_acumulado is null then u.modelos else coalesce((
      select jsonb_object_agg(m.key,
        case
          when (ant.modelos_acumulado ->> m.key) is null then round(m.value::numeric, 4)
          when m.value::numeric < (ant.modelos_acumulado ->> m.key)::numeric then round(m.value::numeric, 4)
          else round(m.value::numeric - (ant.modelos_acumulado ->> m.key)::numeric, 4)
        end)
      from jsonb_each_text(u.modelos_acumulado) m
    ), '{}'::jsonb) end as modelos_corrigido
  from corrigidas c
  join planejamento.uso_turnos u on u.id = c.id
  left join lateral (
    select a.modelos_acumulado from planejamento.uso_turnos a
    where a.slug = u.slug and a.sessao = u.sessao and a.custo_usd > 0
      and (a.fim < u.fim or (a.fim = u.fim and a.id < u.id))
    order by a.fim desc, a.id desc limit 1
  ) ant on true
  where c.custo_turno_usd <> c.custo_corrigido
)
update planejamento.uso_turnos u
set custo_turno_usd = a.custo_corrigido, modelos = a.modelos_corrigido
from alteradas a
where u.id = a.id;

commit;

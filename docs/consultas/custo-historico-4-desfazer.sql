-- DESFAZ o acerto: devolve custo_turno_usd e modelos ao que estava na cópia.
-- Só toca nas linhas que existiam no momento do acerto; turnos gravados depois não mudam.
-- A cópia continua guardada. Apague-a só quando não precisar mais voltar atrás.
begin;

update planejamento.uso_turnos u
set custo_turno_usd = c.custo_turno_usd, modelos = c.modelos
from planejamento.uso_turnos_antes_do_acerto c
where u.id = c.id
  and (u.custo_turno_usd is distinct from c.custo_turno_usd or u.modelos is distinct from c.modelos);

commit;

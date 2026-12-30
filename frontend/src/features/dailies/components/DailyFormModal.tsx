import { gestaoV2 } from '../../panel/gestao';
import { useDraftClose } from '../../panel/useDraftClose';
import { useEffect, useRef, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { LoaderCircle, Trash2 } from 'lucide-react';
import type {
  DailyRowKey,
  DailyTaskRow,
  PostItColorKey,
  ProfileRow,
} from '../../../lib/supabase/database.types';
import type { BoardProject } from '../../projects/services/projectsService';
import { PostItColorPicker } from '../../projects/components/PostItColorPicker';
import { PanelOverlay } from '../../panel/PanelOverlay';
import { useToast } from '../../panel/ToastContext';
import * as service from '../services/dailiesService';
import {
  dailyScheduleFormSchema,
  reminderModeOf,
  reminderOffsetsFor,
  TEAM_ASSIGNEE,
  toRepeatRule,
  type DailyScheduleFormValues,
} from '../schemas';
import { DailyReminderFields } from './DailyReminderFields';
import { DailyReminderTargets } from './DailyReminderTargets';
import { DailyGroupConfirm } from './DailyGroupConfirm';
import { ApiError } from '../../../lib/api/client';
import type { ReminderGroup } from '../services/dailiesService';
import { DailyRepeatFields } from './DailyRepeatFields';
import { DAILY_ROW_LABELS } from '../hooks/useDailies';
import { formatDayShort, parseISODate } from '../weeks';

/** Segunda = 1 … domingo = 7, como no Postgres (`isodow`). */
function isoWeekday(day: string): number {
  return parseISODate(day).getUTCDay() || 7;
}

interface DailyFormModalProps {
  /** null → criação na célula (day, rowKey); post-it → edição. */
  task: DailyTaskRow | null;
  day: string;
  rowKey: DailyRowKey;
  /** Projetos do Kanban oferecidos no vínculo opcional. */
  projects: BoardProject[];
  initialProjectId?: string;
  /** Perfis ativos oferecidos como responsável. */
  profiles: ProfileRow[];
  /** Id do usuário logado — vira o responsável sugerido num post-it novo. */
  currentUserId: string | null;
  onClose(): void;
  onSaved(): void;
  onMoveToDate?(day: string): Promise<void>;
}

export function DailyFormModal({
  task,
  day,
  rowKey,
  projects,
  initialProjectId,
  profiles,
  currentUserId,
  onClose,
  onSaved,
  onMoveToDate,
}: DailyFormModalProps) {
  const { toast } = useToast();
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [moving, setMoving] = useState(false);
  const [moveDay, setMoveDay] = useState<string | null>(null);
  const [step, setStep] = useState(0);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const isEdit = task !== null;
  // Repetição nasce em Planejamento; um post-it já repetido pode mudar a regra.
  const series = isEdit && task.series_id && task.repeat ? task.repeat : null;
  const canRepeat = isEdit ? series !== null : rowKey === 'planejamento';
  const ruleDay = task?.series_day ?? day;

  const {
    register,
    handleSubmit,
    trigger,
    setValue,
    control,
    formState: { isDirty, errors },
  } = useForm<DailyScheduleFormValues>({
    resolver: zodResolver(dailyScheduleFormSchema),
    defaultValues: {
      ...(isEdit
        ? {
            title: task.title,
            description: task.description,
            colorKey: task.color_key,
            projectId: task.project_id ?? '',
            assigneeId: task.assigned_to_team ? TEAM_ASSIGNEE : task.assignee_id ?? '',
            startTime: task.start_time?.slice(0, 5) ?? '',
          }
        : {
            title: '',
            description: '',
            colorKey: 'amarelo',
            projectId: initialProjectId ?? '',
            // Colar um post-it para si mesmo é o caso comum; trocar é um clique.
            assigneeId: currentUserId ?? '',
            startTime: '',
          }),
      repeatMode: series?.frequency ?? 'none',
      weekdays: series?.frequency === 'weekly' ? series.weekdays : [isoWeekday(ruleDay)],
      monthDay: series?.frequency === 'monthly' ? series.monthDay : Number(ruleDay.slice(8, 10)),
      endsOn: series?.endsOn ?? '',
      reminderMode: reminderModeOf(task?.reminder_offsets ?? []),
      reminderOffsets: task?.reminder_offsets ?? [],
      reminderNotifyAssignee: task?.reminder_notify_assignee ?? true,
      reminderPersonalUserId: task?.reminder_personal_user_id ?? '',
      reminderGroups: task?.reminder_groups ?? [],
      scope: 'one',
    },
  });
  const [repeatMode, scope, reminderMode, startTimeValue, assigneeId, notifyAssignee, titleValue, personalUserId] = useWatch({
    control,
    name: ['repeatMode', 'scope', 'reminderMode', 'startTime', 'assigneeId', 'reminderNotifyAssignee', 'title', 'reminderPersonalUserId'],
  });
  const [groups, setGroups] = useState<ReminderGroup[] | null>(null);
  useEffect(() => {
    stepHeading.current?.closest('.panel-modal, .panel-drawer')?.scrollTo?.({ top: 0 });
    stepHeading.current?.focus();
  }, [step]);
  const [groupsError, setGroupsError] = useState<string | null>(null);
  useEffect(() => {
    if (reminderMode === 'none' || groups || groupsError) return;
    service.fetchReminderGroups().then(setGroups).catch((error: unknown) =>
      setGroupsError(`Grupos indisponíveis: ${error instanceof Error ? error.message : 'falha ao consultar o WhatsApp.'}`));
  }, [reminderMode, groups, groupsError]);
  /** Valores aguardando a confirmação de grupos de cliente / todos os grupos. */
  const [pending, setPending] = useState<DailyScheduleFormValues | null>(null);
  const [recipients, setRecipients] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (reminderMode === 'none' || recipients) return;
    service.fetchReminderRecipients().then(setRecipients).catch(() => undefined);
  }, [reminderMode, recipients]);
  const assigneeName = profiles.find((p) => p.id === assigneeId)?.name ?? null;
  const assigneeLabel = assigneeId === TEAM_ASSIGNEE ? 'Equipe' : assigneeName;
  const personalName = personalUserId
    ? profiles.find((p) => p.id === personalUserId)?.name ?? null
    : assigneeName;
  const applyToSeries = series !== null && scope === 'series';

  const previouslyConfirmed = new Set(task?.reminder_confirmed_groups ?? []);
  const groupsToConfirm = (values: DailyScheduleFormValues) => {
    if (reminderOffsetsFor(values).length === 0) return { clients: [], allCount: null };
    const chosen = new Set(values.reminderGroups);
    const clients = (groups ?? []).filter((g) => g.client && chosen.has(g.jid) && !previouslyConfirmed.has(g.jid));
    const unchangedAll = (task?.reminder_groups.length ?? 0) === chosen.size
      && (task?.reminder_groups ?? []).every((jid) => chosen.has(jid));
    const allCount = groups && groups.length > 1 && chosen.size === groups.length && !unchangedAll
      ? groups.length : null;
    return { clients, allCount };
  };

  const onSubmit = handleSubmit(async (values) => {
    const { clients, allCount } = groupsToConfirm(values);
    if (clients.length || allCount !== null) {
      setPending(values);
      return;
    }
    await save(values, false);
  });

  async function save(values: DailyScheduleFormValues, confirmedNow: boolean) {
    // Grupos de cliente já confirmados antes continuam valendo; o servidor
    // exige a confirmação a cada salvamento que inclua grupo de cliente.
    const confirmClientGroups = confirmedNow
      || values.reminderGroups.every((jid) => !groups?.find((g) => g.jid === jid)?.client || previouslyConfirmed.has(jid));
    const reminderNotifyAssignee = values.reminderNotifyAssignee;
    const reminderPersonalUserId = values.reminderNotifyAssignee && reminderOffsetsFor(values).length
      ? values.reminderPersonalUserId || null : null;
    const reminderGroups = reminderOffsetsFor(values).length ? values.reminderGroups : [];
    const assignedToTeam = values.assigneeId === TEAM_ASSIGNEE;
    const selectedAssigneeId = assignedToTeam ? null : values.assigneeId || null;
    setSubmitting(true);
    try {
      const startTime = values.startTime === '' ? null : values.startTime;
      const repeat = toRepeatRule(values);
      const reminderOffsets = reminderOffsetsFor(values);
      if (isEdit && applyToSeries && repeat) {
        await service.updateDailySeries(task.id, {
          title: values.title,
          description: values.description,
          colorKey: values.colorKey as PostItColorKey,
          projectId: values.projectId === '' ? null : values.projectId,
          assigneeId: selectedAssigneeId,
          assignedToTeam,
          startTime,
          reminderOffsets,
          reminderNotifyAssignee,
          reminderPersonalUserId,
          reminderGroups,
          confirmClientGroups,
          repeat,
        });
        toast('success', 'Repetição atualizada a partir deste dia.');
      } else if (isEdit) {
        await service.updateDailyTask(task.id, {
          title: values.title,
          description: values.description,
          color_key: values.colorKey as PostItColorKey,
          project_id: values.projectId === '' ? null : values.projectId,
          assignee_id: selectedAssigneeId,
          assigned_to_team: assignedToTeam,
          start_time: startTime,
          reminder_offsets: reminderOffsets,
          reminder_notify_assignee: reminderNotifyAssignee,
          reminder_personal_user_id: reminderPersonalUserId,
          reminder_groups: reminderGroups,
          confirm_client_groups: confirmClientGroups,
        });
        toast('success', 'Post-it atualizado.');
      } else {
        await service.createDailyTask({
          title: values.title,
          description: values.description,
          colorKey: values.colorKey as PostItColorKey,
          day,
          rowKey,
          projectId: values.projectId === '' ? null : values.projectId,
          assigneeId: selectedAssigneeId,
          assignedToTeam,
          startTime,
          reminderOffsets,
          reminderNotifyAssignee,
          reminderPersonalUserId,
          reminderGroups,
          confirmClientGroups,
          repeat,
        });
        if (repeat) toast('success', 'Repetição criada. Os próximos post-its já aparecem no mural.');
        else toast('success', `Post-it colado em ${DAILY_ROW_LABELS[rowKey]} de ${formatDayShort(day)}.`);
      }
      onSaved();
      onClose();
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        // Algum grupo virou de cliente depois que a lista carregou.
        setGroups(null);
        setPending(null);
        toast('error', 'Um dos grupos agora é de cliente. Revise a lista e salve de novo para confirmar.');
        return;
      }
      toast(
        'error',
        error instanceof Error ? error.message : 'Falha ao salvar o post-it. Tente novamente.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  const pendingCheck = pending ? groupsToConfirm(pending) : null;
  const firstOffset = pending ? Math.max(...reminderOffsetsFor(pending)) : 0;
  const leadTime = firstOffset >= 1440 ? '1 dia'
    : firstOffset >= 60 ? `${Math.floor(firstOffset / 60)} h${firstOffset % 60 ? ` ${firstOffset % 60} min` : ''}`
      : `${firstOffset} min`;
  const previewText = [
    `⏰ Em ${leadTime} (${startTimeValue || '--:--'}): ${titleValue || 'Título do post-it'}`,
    `Responsável: ${assigneeLabel ?? '—'}`,
  ].join('\n');

  const onDelete = async () => {
    if (!task) return;
    setDeleting(true);
    try {
      await service.deleteDailyTask(task.id, applyToSeries ? 'series' : 'one');
      toast('success', applyToSeries ? 'Repetição encerrada a partir deste dia.' : 'Post-it removido.');
      onSaved();
      onClose();
    } catch (error) {
      toast('error', error instanceof Error ? error.message : 'Falha ao remover o post-it.');
    } finally {
      setDeleting(false);
    }
  };

  const busy = submitting || deleting || moving;

  async function moveToDate() {
    if (!onMoveToDate || !moveDay || moveDay === day) return;
    setMoving(true);
    try {
      await onMoveToDate(moveDay);
    } finally {
      setMoving(false);
    }
  }
  const steps = canRepeat
    ? ['Tarefa', 'Horário e avisos', 'Repetição', 'Detalhes']
    : ['Tarefa', 'Horário e avisos', 'Detalhes'];
  const lastStep = steps.length - 1;
  async function nextStep() {
    const fields: (keyof DailyScheduleFormValues)[] = step === 0
      ? ['title', 'assigneeId', 'projectId']
      : step === 1
        ? ['startTime', 'reminderMode', 'reminderOffsets', 'reminderNotifyAssignee',
          'reminderPersonalUserId', 'reminderGroups']
        : ['repeatMode', 'weekdays', 'monthDay', 'endsOn'];
    if (await trigger(fields, { shouldFocus: true })) setStep((current) => Math.min(current + 1, lastStep));
  }

  const { requestClose, prompt } = useDraftClose(isDirty, busy, onClose);
  return (
    <>
    <PanelOverlay variant={gestaoV2 ? 'drawer' : 'modal'} closeButton labelledBy="daily-form-title" onClose={requestClose}>
      <form onSubmit={(event) => {
        if (step === lastStep) void onSubmit(event);
        else { event.preventDefault(); void nextStep(); }
      }} noValidate style={{ display: 'grid', gap: 20 }}>
        <div>
          <p className="panel-eyebrow" style={{ marginBottom: 8 }}>
            {DAILY_ROW_LABELS[rowKey]} · {formatDayShort(day)}
          </p>
          <h2 id="daily-form-title">{gestaoV2 ? (isEdit ? 'Editar diária' : 'Nova diária') : isEdit ? 'Editar post-it' : 'Novo post-it do dia'}</h2>
        </div>

        <nav aria-label="Etapas do post-it">
          <ol className={`daily-steps${canRepeat ? ' daily-steps--four' : ''}`}>
            {steps.map((name, index) => (
              <li key={name}>
                <button type="button" className={`daily-steps__item${step === index ? ' daily-steps__item--current' : ''}`}
                  aria-current={step === index ? 'step' : undefined}
                  disabled={index > step || busy || pending !== null}
                  onClick={() => setStep(index)}>
                  <span>{index + 1}</span>{name}
                </button>
              </li>
            ))}
          </ol>
        </nav>
        <h3 ref={stepHeading} tabIndex={-1} className="daily-step-title">{steps[step]}</h3>

        {step === 0 && <>
        <div className="panel-field">
          <label htmlFor="daily-title">O que será feito? *</label>
          <input
            id="daily-title"
            className="panel-input"
            maxLength={120}
            aria-invalid={Boolean(errors.title)}
            {...register('title')}
          />
          {errors.title && <p className="panel-field__error">{errors.title.message}</p>}
        </div>

        <div className="panel-field">
          <label htmlFor="daily-assignee">Responsável *</label>
          <select
            id="daily-assignee"
            className="panel-select"
            aria-invalid={Boolean(errors.assigneeId)}
            {...register('assigneeId', {
              onChange: (event) => {
                if (event.target.value === TEAM_ASSIGNEE && !personalUserId) {
                  setValue('reminderNotifyAssignee', false);
                }
              },
            })}
          >
            <option value="">Selecione quem vai fazer…</option>
            <option value={TEAM_ASSIGNEE}>Equipe</option>
            {profiles.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.name}
              </option>
            ))}
          </select>
          {errors.assigneeId && (
            <p className="panel-field__error">{errors.assigneeId.message}</p>
          )}
        </div>

        <div className="panel-field">
          <label htmlFor="daily-project">Projeto (opcional)</label>
          <select id="daily-project" className="panel-select" {...register('projectId')}>
            <option value="">Sem projeto — tarefa avulsa</option>
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
          <p className="panel-field__hint">
            Vincule quando o trabalho do dia pertencer a um projeto do Kanban.
          </p>
        </div>

        </>}

        {step === 1 && <>

        <div className="panel-field">
          <label htmlFor="daily-start-time">Horário (opcional)</label>
          <input
            id="daily-start-time"
            type="time"
            className="panel-input daily-time"
            aria-invalid={Boolean(errors.startTime)}
            {...register('startTime', { onChange: (event) => {
              if (!event.target.value) {
                setValue('reminderMode', 'none');
                setValue('reminderOffsets', []);
              }
            } })}
          />
          {errors.startTime && <p className="panel-field__error">{errors.startTime.message}</p>}
        </div>

        <DailyReminderFields
          control={control}
          register={register}
          reminderMode={reminderMode}
          hasTime={startTimeValue !== ''}
          personalName={personalName}
          assigneeReachable={recipients && (personalUserId || assigneeId)
            ? recipients.has(personalUserId || assigneeId) : null}
          notifyAssignee={notifyAssignee}
        />
        {errors.reminderOffsets && <p className="panel-field__error">{errors.reminderOffsets.message}</p>}

        {reminderMode !== 'none' && (
          <DailyReminderTargets
            control={control}
            register={register}
            assigneeName={assigneeName}
            profiles={profiles}
            currentUserId={currentUserId}
            recipients={recipients}
            selectedPersonalUserId={personalUserId}
            notifyPerson={notifyAssignee}
            groups={groups}
            groupsError={groupsError}
          />
        )}
        {errors.reminderPersonalUserId && <p className="panel-field__error">{errors.reminderPersonalUserId.message}</p>}
        {errors.reminderGroups && <p className="panel-field__error">{errors.reminderGroups.message}</p>}

        </>}

        {canRepeat && step === 2 && <>
        {series && (
          <fieldset className="panel-field daily-scope">
            <legend>Aplicar a</legend>
            <div className="daily-scope__options">
              <label className="panel-checkbox">
                <input type="radio" value="one" {...register('scope')} /> Só este dia
              </label>
              <label className="panel-checkbox">
                <input type="radio" value="series" {...register('scope')} /> Este e os próximos
              </label>
            </div>
          </fieldset>
        )}

        {canRepeat && (!series || applyToSeries) && (
          <DailyRepeatFields
            control={control}
            register={register}
            errors={errors}
            repeatMode={repeatMode}
            allowNone={!series}
          />
        )}

        </>}

        {step === lastStep && <>

        <div className="panel-field">
          <label htmlFor="daily-description">Detalhes</label>
          <textarea
            id="daily-description"
            className="panel-textarea"
            rows={3}
            {...register('description')}
          />
          {errors.description && (
            <p className="panel-field__error">{errors.description.message}</p>
          )}
        </div>

        <div className="panel-field">
          <span id="daily-color-label">Cor do post-it *</span>
          <Controller
            control={control}
            name="colorKey"
            render={({ field }) => (
              <PostItColorPicker
                idPrefix="daily-color"
                value={(field.value as PostItColorKey) ?? null}
                onChange={field.onChange}
              />
            )}
          />
          {errors.colorKey && <p className="panel-field__error">{errors.colorKey.message}</p>}
        </div>

        </>}

        {pending && pendingCheck && (
          <DailyGroupConfirm
            clientGroups={pendingCheck.clients}
            allCount={pendingCheck.allCount}
            preview={previewText}
            busy={submitting}
            onCancel={() => setPending(null)}
            onConfirm={() => void save(pending, true)}
          />
        )}

        <div
          className="draft-actions"
          style={{ display: pending ? 'none' : 'flex', gap: 10, justifyContent: 'flex-end', flexWrap: 'wrap' }}
        >
          {isEdit && (
            <button
              type="button"
              className="panel-btn panel-btn--danger"
              onClick={() => void onDelete()}
              disabled={busy}
              style={{ marginRight: 'auto' }}
            >
              {deleting ? (
                <LoaderCircle size={15} aria-hidden="true" style={{ animation: 'panel-spin 900ms linear infinite' }} />
              ) : (
                <Trash2 size={15} aria-hidden="true" />
              )}
              {applyToSeries ? 'Parar de repetir' : 'Remover'}
            </button>
          )}
          {onMoveToDate && step === 0 && moveDay === null && (
            <button type="button" className="panel-btn" onClick={() => setMoveDay(day)} disabled={busy}>
              Mover para data
            </button>
          )}
          <button type="button" className="panel-btn" onClick={requestClose} disabled={busy}>
            Cancelar
          </button>
          {step > 0 && (
            <button type="button" className="panel-btn" onClick={() => setStep(step - 1)} disabled={busy}>
              Voltar
            </button>
          )}
          <button type="submit" className="panel-btn panel-btn--primary" disabled={busy}>
            {submitting && <LoaderCircle size={15} aria-hidden="true" style={{ animation: 'panel-spin 900ms linear infinite' }} />}
            {gestaoV2 && submitting ? (isEdit ? 'Salvando…' : 'Criando…') : step < lastStep ? 'Próximo' : isEdit ? 'Salvar' : repeatMode !== 'none' ? 'Criar repetição' : gestaoV2 ? 'Criar diária' : 'Colar post-it'}
          </button>
        </div>
        {onMoveToDate && step === 0 && moveDay !== null && (
          <div className="daily-move-date">
            <div className="panel-field">
              <label htmlFor="daily-move-day">Nova data</label>
              <input id="daily-move-day" className="panel-input" type="date" autoFocus
                value={moveDay} onInput={(event) => setMoveDay(event.currentTarget.value)} />
            </div>
            <button type="button" className="panel-btn" onClick={() => void moveToDate()}
              disabled={busy || !moveDay || moveDay === day}>
              {moving ? 'Movendo…' : 'Mover post-it'}
            </button>
          </div>
        )}
      </form>
    </PanelOverlay>
    {prompt}
    </>
  );
}

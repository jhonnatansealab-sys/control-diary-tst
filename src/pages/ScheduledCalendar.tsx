import { Anchor, CalendarClock, CheckCircle2, ChevronLeft, ChevronRight, Clock, MapPin, Pencil, Ship, X } from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";
import type { AuthUser, ScheduleRecord, SystemSettings } from "../types";
import { DetailItem, ExpensesBlock, PeopleBlock, ScheduleFormModal } from "./Schedule";
import {
  buildScheduleToSave,
  cloneDraft,
  effectiveStatus,
  formatDateTime,
  formatPeriod,
  recordDays,
  statusClass,
  validateDraft,
  type ScheduleDraft,
} from "../lib/scheduleHelpers";

interface ScheduledCalendarProps {
  user: AuthUser;
  settings: SystemSettings;
  records: ScheduleRecord[];
  onUpdate: (record: ScheduleRecord) => Promise<boolean>;
}

const WEEKDAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const MAX_CHIPS = 3;

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function localToday() {
  const now = new Date();
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

function shiftMonth(month: string, delta: number) {
  const [year, number] = month.split("-").map(Number);
  const next = new Date(year, number - 1 + delta, 1);
  return `${next.getFullYear()}-${pad(next.getMonth() + 1)}`;
}

function formatLongDate(date: string) {
  return new Intl.DateTimeFormat("pt-BR", { dateStyle: "full" }).format(new Date(`${date}T12:00:00`));
}

function timeOf(record: ScheduleRecord) {
  return record.scheduledAt.slice(11, 16);
}

function isMultiDay(record: ScheduleRecord) {
  return !!record.endDate && record.endDate > record.scheduledAt.slice(0, 10);
}

// First day shows the start time; following days are marked as a continuation.
function chipLabel(record: ScheduleRecord, day: string) {
  return day === record.scheduledAt.slice(0, 10) ? `${timeOf(record)} ${record.vessel}` : `↳ ${record.vessel}`;
}

function hasNoTst(record: ScheduleRecord) {
  return record.status !== "Cancelado" && !record.dayTsts.length && !record.nightTsts.length;
}

export function ScheduledCalendar({ user, settings, records, onUpdate }: ScheduledCalendarProps) {
  const canEdit = user.role === "admin" || user.role === "supervisor";
  const today = localToday();
  const currentMonth = today.slice(0, 7);
  const [month, setMonth] = useState(currentMonth);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [selectedRecord, setSelectedRecord] = useState<ScheduleRecord | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<ScheduleRecord | null>(null);
  const [draft, setDraft] = useState<ScheduleDraft | null>(null);
  const [observation, setObservation] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const [year, monthNumber] = month.split("-").map(Number);

  const recordsByDay = useMemo(() => {
    const map = new Map<string, ScheduleRecord[]>();
    records
      .filter((record) => !record.archived)
      .forEach((record) => {
        recordDays(record).forEach((day) => map.set(day, [...(map.get(day) ?? []), record]));
      });
    map.forEach((list) => list.sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt)));
    return map;
  }, [records]);

  const cells = useMemo(() => {
    const daysInMonth = new Date(year, monthNumber, 0).getDate();
    const offset = new Date(year, monthNumber - 1, 1).getDay();
    return [
      ...Array.from({ length: offset }, () => null),
      ...Array.from({ length: daysInMonth }, (_, index) => `${month}-${pad(index + 1)}`),
    ];
  }, [month, monthNumber, year]);

  const monthLabel = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric" })
    .format(new Date(year, monthNumber - 1, 1));

  const monthTotal = cells.reduce(
    (sum, date) => sum + (date ? (recordsByDay.get(date)?.length ?? 0) : 0),
    0,
  );
  const monthWithoutTst = cells.reduce(
    (sum, date) => sum + (date ? (recordsByDay.get(date) ?? []).filter(hasNoTst).length : 0),
    0,
  );

  const dayRecords = selectedDay ? recordsByDay.get(selectedDay) ?? [] : [];
  // Keep the open record in sync after an edit.
  const openRecord = selectedRecord
    ? records.find((record) => record.id === selectedRecord.id) ?? selectedRecord
    : null;

  function openEdit(record: ScheduleRecord) {
    setEditingRecord(record);
    setDraft(cloneDraft(record));
    setObservation("");
    setError("");
    setFormOpen(true);
  }

  function closeForm() {
    setFormOpen(false);
    setEditingRecord(null);
    setDraft(null);
    setObservation("");
    setError("");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!editingRecord || !draft) return;
    const validation = validateDraft(draft);
    if (validation) {
      setError(validation);
      return;
    }
    if (!observation.trim()) {
      setError("Informe a observação/motivo da edição para manter o histórico completo.");
      return;
    }
    setSaving(true);
    const saved = await onUpdate(buildScheduleToSave(editingRecord, draft, observation, user.name));
    setSaving(false);
    if (!saved) {
      setError("Não foi possível salvar o atendimento.");
      return;
    }
    closeForm();
  }

  return (
    <>
      <section className="page-heading">
        <span className="eyebrow">ATENDIMENTO PROGRAMADO</span>
        <h1>Atendimento Programado</h1>
        <p>
          {canEdit
            ? "Calendário dos atendimentos criados no Controle de Atendimento. Clique em um dia para ver os atendimentos e definir ou alterar os TSTs."
            : "Calendário dos atendimentos programados. Clique em um dia para ver os atendimentos e quem está escalado."}
        </p>
      </section>

      <section className="panel sched-cal-panel">
        <div className="panel-header">
          <div>
            <h2 className="sched-cal-month">{monthLabel}</h2>
            <p>
              {monthTotal} {monthTotal === 1 ? "atendimento" : "atendimentos"} no mês
              {monthWithoutTst > 0 && ` · ${monthWithoutTst} sem TST definido`}
            </p>
          </div>
          {canEdit ? (
            <div className="sched-cal-nav">
              <button type="button" className="icon-button" aria-label="Mês anterior" onClick={() => setMonth(shiftMonth(month, -1))}>
                <ChevronLeft size={20} />
              </button>
              <button
                type="button"
                className="button button-secondary sched-cal-today"
                disabled={month === currentMonth}
                onClick={() => setMonth(currentMonth)}
              >
                Hoje
              </button>
              <button type="button" className="icon-button" aria-label="Próximo mês" onClick={() => setMonth(shiftMonth(month, 1))}>
                <ChevronRight size={20} />
              </button>
            </div>
          ) : (
            <CalendarClock size={22} />
          )}
        </div>
        <div className="sched-cal-legend">
          <span className="schedule-status schedule-status-programado">Programado</span>
          <span className="schedule-status schedule-status-em-andamento">Em andamento</span>
          <span className="schedule-status schedule-status-concluido">Concluído</span>
          <span className="schedule-status schedule-status-cancelado">Cancelado</span>
          <span className="schedule-status schedule-status-cancelado-parcial">Cancelado parcial</span>
          <span className="schedule-status schedule-status-cancelado-total">Cancelado total</span>
          <span className="sched-cal-legend-note">Sem TST = TSTs ainda não definidos</span>
        </div>
        <div className="sched-cal-grid">
          {WEEKDAYS.map((weekday) => <div className="sched-cal-weekday" key={weekday}>{weekday}</div>)}
          {cells.map((date, index) => {
            if (!date) return <div className="sched-cal-empty" key={`empty-${index}`} />;
            const day = Number(date.slice(8));
            const items = recordsByDay.get(date) ?? [];
            return (
              <button
                type="button"
                key={date}
                className={`sched-cal-day ${date === today ? "today" : ""} ${items.length ? "has-items" : ""}`}
                onClick={() => setSelectedDay(date)}
              >
                <strong>{day}</strong>
                {items.slice(0, MAX_CHIPS).map((record) => (
                  <span
                    key={record.id}
                    className={`sched-chip ${statusClass(effectiveStatus(record))} ${hasNoTst(record) ? "sched-chip-notst" : ""}`}
                    title={`${record.vessel} · ${record.osNumber}${isMultiDay(record) ? ` · ${formatPeriod(record)}` : ""}${hasNoTst(record) ? " · sem TST" : ""}`}
                  >
                    {chipLabel(record, date)}
                  </span>
                ))}
                {items.length > MAX_CHIPS && <span className="sched-chip-more">+{items.length - MAX_CHIPS} mais</span>}
              </button>
            );
          })}
        </div>
      </section>

      {selectedDay && !openRecord && !formOpen && (
        <div className="modal-backdrop" onClick={() => setSelectedDay(null)}>
          <section className="modal sched-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <div><span className="eyebrow">ATENDIMENTOS DO DIA</span><h2>{formatLongDate(selectedDay)}</h2></div>
              <button className="icon-button" type="button" onClick={() => setSelectedDay(null)}><X size={20} /></button>
            </div>
            <div className="sched-day-list">
              {dayRecords.map((record) => (
                <button type="button" key={record.id} className="sched-day-card" onClick={() => setSelectedRecord(record)}>
                  <div>
                    <strong>{record.vessel}</strong>
                    <small>OS {record.osNumber} · {record.serviceType} · {isMultiDay(record) ? formatPeriod(record) : timeOf(record)}</small>
                    <small>{record.region}{record.post ? ` - ${record.post}` : ""}</small>
                    <small>
                      {hasNoTst(record)
                        ? "Sem TST definido"
                        : `TSTs: ${[...record.dayTsts, ...record.nightTsts].map((person) => person.name).join(", ") || "—"}`}
                    </small>
                  </div>
                  <span className={`schedule-status ${statusClass(effectiveStatus(record))}`}>{effectiveStatus(record)}</span>
                </button>
              ))}
              {!dayRecords.length && <div className="schedule-empty">Nenhum atendimento programado para este dia.</div>}
            </div>
            <div className="form-actions">
              <button className="button button-secondary" type="button" onClick={() => setSelectedDay(null)}>Fechar</button>
            </div>
          </section>
        </div>
      )}

      {openRecord && !formOpen && (
        <div className="modal-backdrop">
          <section className="modal schedule-detail-modal">
            <div className="modal-header">
              <div>
                <span className="eyebrow">DETALHES DO ATENDIMENTO</span>
                <h2>{openRecord.osNumber}</h2>
                <span className={`schedule-status ${statusClass(effectiveStatus(openRecord))}`}>{effectiveStatus(openRecord)}</span>
              </div>
              <button className="icon-button" type="button" onClick={() => setSelectedRecord(null)}><X size={20} /></button>
            </div>
            <div className="schedule-detail-grid">
              <DetailItem icon={Ship} label="Embarcação" value={openRecord.vessel} />
              <DetailItem icon={CalendarClock} label="Data da solicitação" value={`${formatDateTime(openRecord.scheduledAt)}${isMultiDay(openRecord) ? ` · período: ${formatPeriod(openRecord)}` : ""}`} />
              <DetailItem icon={CheckCircle2} label="Tipo de atendimento" value={openRecord.serviceType} />
              <DetailItem icon={MapPin} label="Região de atendimento" value={openRecord.region} />
              <DetailItem icon={Anchor} label="Posto de atendimento" value={openRecord.post} />
              <DetailItem icon={Clock} label="Programação" value={openRecord.programs.map((program) => `${program.shift}: ${program.timeRange}`).join(" / ")} />
            </div>
            <div className="schedule-people-grid">
              <PeopleBlock title="TSTs diurnos" people={openRecord.dayTsts} tone="day" />
              <PeopleBlock title="TSTs noturnos" people={openRecord.nightTsts} tone="night" />
              <PeopleBlock title="Suporte da CBO" people={openRecord.cboSupports} tone="support" />
            </div>
            {canEdit && <ExpensesBlock expenses={openRecord.expenses} />}
            <div className="form-actions">
              {canEdit && (
                <button className="button button-primary" type="button" onClick={() => openEdit(openRecord)}>
                  <Pencil size={17} /> {hasNoTst(openRecord) ? "Definir TSTs" : "Editar"}
                </button>
              )}
              <button className="button button-secondary" type="button" onClick={() => setSelectedRecord(null)}>Voltar</button>
            </div>
          </section>
        </div>
      )}

      {formOpen && draft && (
        <ScheduleFormModal
          draft={draft}
          settings={settings}
          error={error}
          saving={saving}
          editing
          observation={observation}
          onDraftChange={setDraft}
          onObservationChange={setObservation}
          onClose={closeForm}
          onSubmit={submit}
        />
      )}
    </>
  );
}

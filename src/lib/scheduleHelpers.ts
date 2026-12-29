import { phonePattern } from "./phone";
import type {
  ScheduleChangeLog,
  ScheduleContact,
  ScheduleDisplayStatus,
  ScheduleExpense,
  ScheduleProgramTurn,
  ScheduleRecord,
} from "../types";

function createClientId(prefix: string) {
  const random = typeof crypto.randomUUID === "function"
    ? crypto.randomUUID().slice(0, 8)
    : `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  return `${prefix}-${random}`;
}

export function emptyContact(prefix: string): ScheduleContact {
  return { id: createClientId(prefix), name: "", contact: "", inTraining: false };
}

export function emptyExpense(): ScheduleExpense {
  return { id: createClientId("exp"), description: "", value: 0 };
}

export function formatMoney(value: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

export function expensesTotal(expenses: ScheduleExpense[] | undefined) {
  return (expenses ?? []).reduce((sum, expense) => sum + Math.round((expense.value || 0) * 100), 0) / 100;
}

// Cancelled TSTs turn the atendimento into "Cancelado parcial" (some) or "Cancelado total" (all).
export function effectiveStatus(record: Pick<ScheduleRecord, "status" | "dayTsts" | "nightTsts">): ScheduleDisplayStatus {
  if (record.status === "Cancelado") return record.status;
  const tsts = [...record.dayTsts, ...record.nightTsts].filter((tst) => tst.name);
  const cancelled = tsts.filter((tst) => tst.cancelled).length;
  if (!cancelled) return record.status;
  return cancelled === tsts.length ? "Cancelado total" : "Cancelado parcial";
}

export type ScheduleDraft = Omit<ScheduleRecord, "id" | "createdAt" | "createdBy">;

function toDateTimeLocalInput(value: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const offsetDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return offsetDate.toISOString().slice(0, 16);
}

export function cloneDraft(record: ScheduleRecord): ScheduleDraft {
  return {
    vessel: record.vessel,
    scheduledAt: toDateTimeLocalInput(record.scheduledAt),
    endDate: record.endDate ?? "",
    osNumber: record.osNumber,
    serviceType: record.serviceType,
    status: record.status,
    region: record.region,
    post: record.post,
    dayTsts: record.dayTsts.length ? record.dayTsts.map((item) => ({ ...item })) : [emptyContact("day")],
    nightTsts: record.nightTsts.length ? record.nightTsts.map((item) => ({ ...item })) : [emptyContact("night")],
    cboSupports: record.cboSupports.length ? record.cboSupports.map((item) => ({ ...item })) : [emptyContact("cbo")],
    programs: record.programs.map((item) => ({ ...item })),
    expenses: (record.expenses ?? []).map((item) => ({ ...item })),
  };
}

export function formatDateTime(value: string) {
  if (!value) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}

export function formatDay(day: string) {
  const [year, month, date] = day.slice(0, 10).split("-");
  return `${date}/${month}/${year}`;
}

// Every day an atendimento covers: from the start day to the optional end date (capped for safety).
export function recordDays(record: { scheduledAt: string; endDate?: string }) {
  const start = record.scheduledAt.slice(0, 10);
  const end = record.endDate && record.endDate > start ? record.endDate : start;
  const days: string[] = [];
  const cursor = new Date(`${start}T12:00:00`);
  while (days.length < 92) {
    const day = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(cursor.getDate()).padStart(2, "0")}`;
    if (day > end) break;
    days.push(day);
    cursor.setDate(cursor.getDate() + 1);
  }
  return days;
}

export function formatPeriod(record: { scheduledAt: string; endDate?: string }) {
  const start = record.scheduledAt.slice(0, 10);
  return record.endDate && record.endDate > start
    ? `${formatDay(start)} a ${formatDay(record.endDate)}`
    : formatDay(start);
}

export function normalizeText(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function statusClass(status: ScheduleDisplayStatus) {
  return `schedule-status-${normalizeText(status).replace(/\s+/g, "-")}`;
}

function scheduleSnapshot(record: ScheduleRecord) {
  return {
    vessel: record.vessel,
    scheduledAt: record.scheduledAt,
    endDate: record.endDate,
    osNumber: record.osNumber,
    serviceType: record.serviceType,
    status: record.status,
    region: record.region,
    post: record.post,
    dayTsts: record.dayTsts.map((item) => ({ ...item })),
    nightTsts: record.nightTsts.map((item) => ({ ...item })),
    cboSupports: record.cboSupports.map((item) => ({ ...item })),
    programs: record.programs.map((item) => ({ ...item })),
    expenses: (record.expenses ?? []).map((item) => ({ ...item })),
  };
}

function listNames(list: ScheduleContact[]) {
  return list.filter((person) => person.name).map((person) => person.cancelled ? `${person.name} (cancelado)` : person.name).join(", ") || "nenhum";
}

function peopleSignature(list: ScheduleContact[]) {
  return list.map((person) => `${person.name}|${person.contact}|${!!person.cancelled}`).sort().join(";");
}

function programsSignature(list: ScheduleProgramTurn[]) {
  return list.map((program) => `${program.shift}|${program.timeRange}`).sort().join(";");
}

function expensesSignature(list: ScheduleExpense[] | undefined) {
  return (list ?? []).map((expense) => `${expense.description}|${expense.value}`).join(";");
}

function summarizePeopleChange(label: string, before: ScheduleContact[], after: ScheduleContact[]) {
  if (peopleSignature(before) === peopleSignature(after)) return "";
  return `${label}: antes ${listNames(before)}; depois ${listNames(after)}.`;
}

function summarizeScheduleChanges(before: ScheduleRecord, after: ScheduleRecord) {
  const changes = [
    before.osNumber !== after.osNumber ? `OS alterada de ${before.osNumber} para ${after.osNumber}.` : "",
    before.vessel !== after.vessel ? `Embarcação alterada de ${before.vessel} para ${after.vessel}.` : "",
    before.scheduledAt !== after.scheduledAt ? `Data alterada de ${formatDateTime(before.scheduledAt)} para ${formatDateTime(after.scheduledAt)}.` : "",
    (before.endDate ?? "") !== (after.endDate ?? "") ? `Data final alterada de ${before.endDate ? formatDay(before.endDate) : "sem data final"} para ${after.endDate ? formatDay(after.endDate) : "sem data final"}.` : "",
    before.serviceType !== after.serviceType ? `Tipo alterado de ${before.serviceType} para ${after.serviceType}.` : "",
    before.status !== after.status ? `Status alterado de ${before.status} para ${after.status}.` : "",
    before.region !== after.region ? `Região alterada de ${before.region} para ${after.region}.` : "",
    before.post !== after.post ? `Posto alterado de ${before.post} para ${after.post}.` : "",
    summarizePeopleChange("TSTs diurnos", before.dayTsts, after.dayTsts),
    summarizePeopleChange("TSTs noturnos", before.nightTsts, after.nightTsts),
    summarizePeopleChange("Suporte CBO", before.cboSupports, after.cboSupports),
    programsSignature(before.programs) !== programsSignature(after.programs) ? "Programação de atendimento alterada." : "",
    expensesSignature(before.expenses) !== expensesSignature(after.expenses) ? `Despesas alteradas: total antes ${formatMoney(expensesTotal(before.expenses))}; depois ${formatMoney(expensesTotal(after.expenses))}.` : "",
  ].filter(Boolean);
  return changes.join(" ") || "Registro salvo sem diferença detectável nos campos principais.";
}

function createScheduleLog(
  type: ScheduleChangeLog["type"],
  summary: string,
  observation: string,
  changedBy: string,
  after: ScheduleRecord,
  before?: ScheduleRecord,
): ScheduleChangeLog {
  return {
    id: `LOG-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
    type,
    summary,
    observation: observation.trim(),
    changedAt: new Date().toISOString(),
    changedBy,
    before: before ? scheduleSnapshot(before) : undefined,
    after: scheduleSnapshot(after),
  };
}

function validContacts(list: ScheduleContact[]) {
  return list
    .map((contact) => ({ ...contact, name: contact.name.trim(), contact: contact.contact.trim() }))
    .filter((contact) => contact.name || contact.contact);
}

function filledExpenses(list: ScheduleExpense[] | undefined) {
  return (list ?? [])
    .map((expense) => ({ ...expense, description: expense.description.trim() }))
    .filter((expense) => expense.description || expense.value);
}

// Builds the record to persist (new or edited), including the change-history entry.
export function buildScheduleToSave(
  editing: ScheduleRecord | null,
  draft: ScheduleDraft,
  observation: string,
  userName: string,
): ScheduleRecord {
  const nextDraft = {
    ...draft,
    dayTsts: validContacts(draft.dayTsts),
    nightTsts: validContacts(draft.nightTsts),
    cboSupports: validContacts(draft.cboSupports),
    programs: draft.programs.filter((program) => program.timeRange.trim()),
    osNumber: draft.osNumber.trim(),
    expenses: filledExpenses(draft.expenses),
    endDate: draft.endDate || undefined,
  };
  if (editing) {
    const edited: ScheduleRecord = { ...editing, ...nextDraft };
    return {
      ...edited,
      changeHistory: [
        ...(editing.changeHistory ?? []),
        createScheduleLog("Edição", summarizeScheduleChanges(editing, edited), observation, userName, edited, editing),
      ],
    };
  }
  const created: ScheduleRecord = {
    id: `AGD-${Date.now()}`,
    ...nextDraft,
    createdAt: new Date().toISOString(),
    createdBy: userName,
  };
  return {
    ...created,
    changeHistory: [
      createScheduleLog("Criação", "Atendimento criado.", "Registro inicial do atendimento.", userName, created),
    ],
  };
}

export function validateDraft(draft: ScheduleDraft) {
  const dayTsts = validContacts(draft.dayTsts);
  const nightTsts = validContacts(draft.nightTsts);
  const cboSupports = validContacts(draft.cboSupports);
  const programs = draft.programs.filter((program) => program.timeRange.trim());

  if (!draft.vessel || !draft.scheduledAt || !draft.osNumber.trim() || !draft.region || !draft.post || !programs.length) {
    return "Preencha embarcação, data/hora, número da OS, região, posto de atendimento e programação de atendimento.";
  }
  if (draft.endDate && draft.endDate < draft.scheduledAt.slice(0, 10)) {
    return "A data final não pode ser anterior à data inicial do atendimento.";
  }
  if (filledExpenses(draft.expenses).some((expense) => !expense.description || !(expense.value > 0))) {
    return "Cada despesa precisa de descrição e valor maior que zero.";
  }
  const invalidTst = [...dayTsts, ...nightTsts]
    .find((contact) => !contact.name || (contact.contact && !phonePattern.test(contact.contact)));
  if (invalidTst) {
    return "Os TSTs precisam de nome completo. Se informar contato, use o formato (21) 99999-9999.";
  }
  const invalidContact = cboSupports
    .find((contact) => !contact.name || !phonePattern.test(contact.contact));
  if (invalidContact) {
    return "O suporte da CBO precisa de nome completo e contato no formato (21) 99999-9999.";
  }
  return "";
}


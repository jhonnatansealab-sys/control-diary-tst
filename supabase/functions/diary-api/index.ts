import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

type Role = "colaborador" | "supervisor" | "financeiro" | "admin";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, content-type, x-app-session",
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
};

const supabase = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } },
);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function createToken() {
  const random = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(random)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function createSession(role: Role, name: string, username?: string) {
  const token = createToken();
  const tokenHash = await sha256(token);
  const expiresAt = new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString();
  const { error } = await supabase.from("app_sessions").insert({
    token_hash: tokenHash,
    role,
    name,
    username: username ?? null,
    expires_at: expiresAt,
  });
  if (error) throw error;
  return { token, expiresAt };
}

async function getSession(request: Request) {
  const token = request.headers.get("x-app-session");
  if (!token) return null;
  const tokenHash = await sha256(token);
  const { data, error } = await supabase
    .from("app_sessions")
    .select("role,name,username,expires_at")
    .eq("token_hash", tokenHash)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();
  if (error) throw error;
  return data as { role: Role; name: string; username?: string; expires_at: string } | null;
}

async function getSettings(includeAdminSettings = false) {
  const [{ data: settings, error: settingsError }, { data: accounts, error: accountsError }] =
    await Promise.all([
      supabase
        .from("app_settings")
        .select("technicians,vessels,allow_selfie_deletion,service_regions,technician_contacts,cbo_supports,vessel_clients")
        .eq("id", true)
        .single(),
      includeAdminSettings
        ? supabase
          .from("app_access_accounts")
          .select("id,role,name,username,active")
          .order("created_at")
        : Promise.resolve({ data: [], error: null }),
    ]);
  if (settingsError) throw settingsError;
  if (accountsError) throw accountsError;
  return {
    technicians: settings.technicians,
    vessels: settings.vessels,
    serviceRegions: settings.service_regions ?? [],
    technicianContacts: settings.technician_contacts ?? {},
    cboSupports: settings.cbo_supports ?? [],
    vesselClients: settings.vessel_clients ?? {},
    allowSelfieDeletion: includeAdminSettings ? settings.allow_selfie_deletion : false,
    accessAccounts: (accounts ?? []).map((account) => ({ ...account, password: "" })),
  };
}

async function requireSession(request: Request, roles?: Role[]) {
  const session = await getSession(request);
  if (!session) throw new Response("Sessao invalida ou expirada.", { status: 401 });
  if (roles && !roles.includes(session.role)) {
    throw new Response("Acesso nao autorizado.", { status: 403 });
  }
  return session;
}

async function readBody(request: Request) {
  try {
    return await request.json();
  } catch {
    throw new Response("Corpo da requisicao invalido.", { status: 400 });
  }
}

function saoPauloDate() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

interface RecordInput {
  id?: string;
  date?: string;
  technician?: string;
  turns?: TurnInput[];
}

interface TurnInput {
  shift?: string;
  activity?: string;
  vessels?: unknown[];
}

interface ScheduleContactInput {
  name?: string;
  contact?: string;
  inTraining?: boolean;
}

interface ScheduleProgramInput {
  shift?: string;
  timeRange?: string;
}

interface ScheduleInput {
  id?: string;
  vessel?: string;
  scheduledAt?: string;
  endDate?: string;
  osNumber?: string;
  serviceType?: string;
  status?: string;
  region?: string;
  post?: string;
  dayTsts?: ScheduleContactInput[];
  nightTsts?: ScheduleContactInput[];
  cboSupports?: ScheduleContactInput[];
  programs?: ScheduleProgramInput[];
  expenses?: { description?: string; value?: number }[];
}

function scheduleSnapshot(record: ScheduleInput) {
  return {
    vessel: record.vessel,
    scheduledAt: record.scheduledAt,
    endDate: record.endDate,
    osNumber: record.osNumber,
    serviceType: record.serviceType,
    status: record.status,
    region: record.region,
    post: record.post,
    dayTsts: record.dayTsts ?? [],
    nightTsts: record.nightTsts ?? [],
    cboSupports: record.cboSupports ?? [],
    programs: record.programs ?? [],
    expenses: record.expenses ?? [],
  };
}

function createScheduleLog(
  type: "Criação" | "Edição" | "Status",
  summary: string,
  observation: string,
  changedBy: string,
  after: ScheduleInput,
  before?: ScheduleInput,
) {
  return {
    id: `LOG-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`,
    type,
    summary,
    observation: observation.trim(),
    changedAt: new Date().toISOString(),
    changedBy,
    before: before ? scheduleSnapshot(before) : undefined,
    after: scheduleSnapshot(after),
  };
}

function isValidRecord(record: RecordInput | null | undefined) {
  if (
    !record?.id ||
    !record?.date ||
    !record?.technician ||
    !Array.isArray(record.turns) ||
    record.turns.length < 1 ||
    record.turns.length > 2
  ) {
    return false;
  }
  if (
    record.turns.some((turn: TurnInput) =>
      !turn?.shift ||
      !turn?.activity ||
      !Array.isArray(turn.vessels) ||
      turn.vessels.length < 1
    )
  ) {
    return false;
  }
  return record.turns.length !== 2 || record.turns[0].shift !== record.turns[1].shift;
}

function isValidPhone(value: string | undefined) {
  return /^\(\d{2}\)\s\d{5}-\d{4}$/.test(value ?? "");
}

function isValidContactList(contacts: ScheduleContactInput[] | undefined) {
  return Array.isArray(contacts) &&
    contacts.every((contact) => !!contact?.name?.trim() && isValidPhone(contact.contact));
}

function isValidTstList(contacts: ScheduleContactInput[] | undefined) {
  return Array.isArray(contacts) &&
    contacts.every((contact) => !!contact?.name?.trim() && (!contact.contact || isValidPhone(contact.contact)));
}

const REPORT_MAX_BYTES = 8 * 1024 * 1024;
const REPORT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
];

const REPORT_BUCKET = "diary-reports";
const REPORT_EXTENSIONS: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "application/pdf": ".pdf",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
};

function slugify(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

// Readable storage name: first_last_dd-mm-yyyy_<record id>.<ext>. The record id keeps it unique.
function buildReportPath(
  recordId: string,
  technician: string,
  workDate: string | null | undefined,
  fileName: string,
  mimeType: string,
) {
  const parts = slugify(technician).split("_").filter(Boolean);
  const who = parts.length > 1 ? `${parts[0]}_${parts[parts.length - 1]}` : parts[0] || "tst";
  const [year, month, day] = (workDate ?? "").split("-");
  const when = year && month && day ? `${day}-${month}-${year}` : "sem-data";
  const originalExtension = /\.[A-Za-z0-9]{1,5}$/.exec(fileName)?.[0]?.toLowerCase();
  const extension = REPORT_EXTENSIONS[mimeType] ?? originalExtension ?? "";
  return `${who}_${when}_${slugify(recordId)}${extension}`;
}

function dataUrlToBytes(dataUrl: string) {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function bytesToDataUrl(bytes: Uint8Array, mimeType: string) {
  let binary = "";
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

function validateReportFile(fileName: unknown, mimeType: unknown, dataUrl: unknown) {
  if (typeof fileName !== "string" || !fileName.trim() || fileName.length > 200) return "Nome do arquivo invalido.";
  if (typeof mimeType !== "string" || !REPORT_MIME_TYPES.includes(mimeType)) {
    return "Formato nao permitido. Use JPG, PNG, PDF, DOC ou DOCX.";
  }
  const prefix = `data:${mimeType};base64,`;
  if (typeof dataUrl !== "string" || !dataUrl.startsWith(prefix)) return "Arquivo invalido.";
  const base64 = dataUrl.slice(prefix.length);
  if (!base64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return "Arquivo invalido.";
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  const bytes = Math.floor((base64.length * 3) / 4) - padding;
  if (bytes > REPORT_MAX_BYTES) return "O arquivo excede o limite de 8 MB.";
  return { bytes };
}

async function saveDiaryReport(
  recordId: string,
  technician: string,
  report: { fileName: string; mimeType: string; dataUrl: string },
  bytes: number,
  uploadedBy: string,
) {
  const meta = {
    fileName: report.fileName.trim(),
    mimeType: report.mimeType,
    size: bytes,
    uploadedAt: new Date().toISOString(),
    uploadedBy,
  };
  const { data: record, error: recordError } = await supabase
    .from("app_diary_records")
    .select("work_date")
    .eq("id", recordId)
    .maybeSingle();
  if (recordError) throw recordError;
  const { data: previous, error: previousError } = await supabase
    .from("app_diary_reports")
    .select("storage_path")
    .eq("record_id", recordId)
    .maybeSingle();
  if (previousError) throw previousError;

  const storagePath = buildReportPath(recordId, technician, record?.work_date, meta.fileName, meta.mimeType);
  const { error: uploadError } = await supabase.storage
    .from(REPORT_BUCKET)
    .upload(storagePath, dataUrlToBytes(report.dataUrl), { contentType: meta.mimeType, upsert: true });
  if (uploadError) throw uploadError;

  const { error } = await supabase.from("app_diary_reports").upsert({
    record_id: recordId,
    technician,
    file_name: meta.fileName,
    mime_type: meta.mimeType,
    size: meta.size,
    data: null,
    storage_path: storagePath,
    uploaded_at: meta.uploadedAt,
    uploaded_by: meta.uploadedBy,
  });
  if (error) {
    await supabase.storage.from(REPORT_BUCKET).remove([storagePath]);
    throw error;
  }
  if (previous?.storage_path && previous.storage_path !== storagePath) {
    await supabase.storage.from(REPORT_BUCKET).remove([previous.storage_path]);
  }
  return meta;
}

async function readDiaryReportData(row: { data: string | null; storage_path: string | null; mime_type: string }) {
  if (!row.storage_path) return row.data ?? "";
  const { data, error } = await supabase.storage.from(REPORT_BUCKET).download(row.storage_path);
  if (error || !data) throw error ?? new Error("Arquivo do relatorio nao encontrado.");
  return bytesToDataUrl(new Uint8Array(await data.arrayBuffer()), row.mime_type);
}

interface ReceiptInput {
  id?: string;
  imageData?: string;
  fileName?: string;
  value?: number;
}

interface ReimbursementInput {
  id?: string;
  technician?: string;
  receipts?: ReceiptInput[];
  notes?: string;
}

function isValidReimbursement(request: ReimbursementInput | null | undefined) {
  if (
    !request?.id ||
    !request?.technician?.trim() ||
    !Array.isArray(request.receipts) ||
    !request.receipts.length
  ) {
    return false;
  }
  return request.receipts.every((receipt) =>
    !!receipt?.id &&
    typeof receipt.imageData === "string" &&
    receipt.imageData.startsWith("data:image/") &&
    typeof receipt.value === "number" &&
    receipt.value > 0
  );
}

function isValidScheduleRecord(record: ScheduleInput | null | undefined) {
  if (
    !record?.id ||
    !record?.vessel?.trim() ||
    !record?.scheduledAt ||
    !record?.osNumber?.trim() ||
    !record?.region?.trim() ||
    !record?.post?.trim() ||
    !["Operacional", "DOC&CON", "Base"].includes(record.serviceType ?? "") ||
    !["Programado", "Em andamento", "Concluído", "Cancelado"].includes(record.status ?? "") ||
    !Array.isArray(record.programs) ||
    !record.programs.length ||
    record.programs.some((program) =>
      !["Diurno", "Noturno"].includes(program?.shift ?? "") || !program?.timeRange?.trim()
    )
  ) {
    return false;
  }
  if (record.endDate !== undefined && (!/^\d{4}-\d{2}-\d{2}$/.test(record.endDate) || record.endDate < record.scheduledAt.slice(0, 10))) {
    return false;
  }
  if (
    record.expenses !== undefined &&
    (!Array.isArray(record.expenses) || record.expenses.some((expense) =>
      !expense?.description?.trim() || !Number.isFinite(expense.value) || (expense.value ?? 0) <= 0
    ))
  ) {
    return false;
  }
  // TSTs can be defined later, so an atendimento may be saved without any.
  return isValidTstList(record.dayTsts ?? []) &&
    isValidTstList(record.nightTsts ?? []) &&
    isValidContactList(record.cboSupports ?? []);
}

// TSTs may see the scheduled calendar, but not phone numbers or the change history.
function sanitizeScheduleForTst(payload: Record<string, unknown>) {
  const withoutPhones = (list: unknown) =>
    Array.isArray(list) ? list.map((person) => ({ ...person, contact: "" })) : [];
  const rest = { ...payload };
  delete rest.changeHistory;
  delete rest.expenses;
  return {
    ...rest,
    dayTsts: withoutPhones(payload.dayTsts),
    nightTsts: withoutPhones(payload.nightTsts),
    cboSupports: withoutPhones(payload.cboSupports),
  };
}

async function attachReportOrRollback(
  record: RecordInput,
  reportInput: { fileName: string; mimeType: string; dataUrl: string } | undefined,
  bytes: number,
  uploadedBy: string,
) {
  if (!reportInput) return undefined;
  try {
    return await saveDiaryReport(record.id!, record.technician!, reportInput, bytes, uploadedBy);
  } catch (error) {
    await supabase.from("app_diary_records").delete().eq("id", record.id!);
    throw error;
  }
}

// PostgREST caps each response (1000 rows by default), so list endpoints must page.
async function fetchAllRows<T>(
  makeQuery: () => { range: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }> },
  pageSize = 1000,
) {
  const rows: T[] = [];
  for (let from = 0;; from += pageSize) {
    const { data, error } = await makeQuery().range(from, from + pageSize - 1);
    if (error) return { data: null, error };
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
  }
  return { data: rows, error: null };
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const url = new URL(request.url);
    const action = url.searchParams.get("action");

    if (request.method === "GET" && action === "bootstrap") {
      return json({ settings: await getSettings(false) });
    }

    if (request.method === "POST" && action === "manager-login") {
      const body = await readBody(request);
      const { data: account, error } = await supabase
        .from("app_access_accounts")
        .select("id,role,name,username,active")
        .eq("role", body.role)
        .ilike("username", body.username ?? "")
        .eq("active", true)
        .maybeSingle();
      if (error) throw error;
      if (!account) return json({ error: "Usuario ou senha incorretos." }, 401);
      const { data: passwordOk, error: passwordError } = await supabase.rpc(
        "verify_app_password",
        { account_id: account.id, candidate: body.password ?? "" },
      );
      if (passwordError) throw passwordError;
      if (!passwordOk) return json({ error: "Usuario ou senha incorretos." }, 401);
      const session = await createSession(account.role as Role, account.name, account.username);
      return json({
        user: {
          role: account.role,
          name: account.name,
          username: account.username,
          sessionToken: session.token,
        },
      });
    }

    if (request.method === "POST" && action === "collaborator-login") {
      const body = await readBody(request);
      const settings = await getSettings(false);
      if (!settings.technicians.includes(body.technician) || !body.imageData) {
        return json({ error: "Identificacao ou selfie invalida." }, 400);
      }
      const selfieId = `SELFIE-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
      const capturedAt = new Date().toISOString();
      const { error } = await supabase.from("app_selfies").insert({
        id: selfieId,
        technician: body.technician,
        image_data: body.imageData,
        captured_at: capturedAt,
      });
      if (error) throw error;
      const session = await createSession("colaborador", body.technician);
      return json({
        user: {
          role: "colaborador",
          name: body.technician,
          selfieSessionId: selfieId,
          sessionToken: session.token,
        },
      });
    }

    if (request.method === "GET" && action === "state") {
      const session = await requireSession(request);
      const isCollaborator = session.role === "colaborador";
      const recordsQuery = () => {
        const query = supabase
          .from("app_diary_records")
          .select("payload")
          .order("work_date", { ascending: false })
          .order("created_at", { ascending: false })
          .order("id");
        return isCollaborator ? query.eq("technician", session.name) : query;
      };
      const requestsQuery = () => {
        const query = supabase
          .from("app_edit_requests")
          .select("payload")
          .order("created_at", { ascending: false })
          .order("id");
        return isCollaborator ? query.eq("technician", session.name) : query;
      };
      const scheduleQuery = () =>
        supabase
          .from("app_schedule_records")
          .select("payload")
          .order("scheduled_at", { ascending: true })
          .order("id");
      const reportsQuery = () => {
        const query = supabase
          .from("app_diary_reports")
          .select("record_id,file_name,mime_type,size,uploaded_at,uploaded_by")
          .order("record_id");
        return isCollaborator ? query.eq("technician", session.name) : query;
      };
      let reimbursementsQuery = supabase
        .from("app_reimbursement_requests")
        .select("payload")
        .order("created_at", { ascending: false });
      if (isCollaborator) {
        reimbursementsQuery = reimbursementsQuery.eq("technician", session.name);
      }
      const [
        { data: records, error: recordsError },
        { data: requests, error: requestsError },
        { data: scheduleRecords, error: scheduleError },
        { data: reimbursements, error: reimbursementsError },
        { data: reports, error: reportsError },
      ] = await Promise.all([
        fetchAllRows(recordsQuery),
        fetchAllRows(requestsQuery),
        fetchAllRows(scheduleQuery),
        reimbursementsQuery,
        fetchAllRows(reportsQuery),
      ]);
      if (recordsError) throw recordsError;
      if (requestsError) throw requestsError;
      if (scheduleError) throw scheduleError;
      if (reimbursementsError) throw reimbursementsError;
      if (reportsError) throw reportsError;
      const reportByRecord = new Map((reports ?? []).map((item) => [item.record_id, {
        fileName: item.file_name,
        mimeType: item.mime_type,
        size: item.size,
        uploadedAt: item.uploaded_at,
        uploadedBy: item.uploaded_by,
      }]));
      return json({
        records: (records ?? []).map((item) => {
          const record = { ...item.payload };
          delete record.report;
          const report = reportByRecord.get(record.id);
          return report ? { ...record, report } : record;
        }),
        requests: (requests ?? []).map((item) => item.payload),
        scheduleRecords: (scheduleRecords ?? []).map((item) =>
          session.role === "colaborador" ? sanitizeScheduleForTst(item.payload) : item.payload
        ),
        reimbursements: (reimbursements ?? []).map((item) => item.payload),
        settings: await getSettings(session.role === "admin"),
      });
    }

    if (request.method === "POST" && action === "record") {
      const session = await requireSession(request, ["colaborador", "supervisor", "admin"]);
      const body = await readBody(request);
      const record = body.record;
      if (!isValidRecord(record)) {
        return json({ error: "Registro invalido." }, 400);
      }
      if (session.role === "colaborador" && record.technician !== session.name) {
        return json({ error: "Colaborador so pode registrar a propria diaria." }, 403);
      }
      const reportInput = body.report;
      let reportBytes = 0;
      if (reportInput) {
        const validation = validateReportFile(reportInput.fileName, reportInput.mimeType, reportInput.dataUrl);
        if (typeof validation === "string") return json({ error: validation }, 400);
        reportBytes = validation.bytes;
      }
      if (session.role === "colaborador" && !reportInput) {
        const { data: clientSettings, error: clientError } = await supabase
          .from("app_settings")
          .select("vessel_clients")
          .eq("id", true)
          .single();
        if (clientError) throw clientError;
        const clients = (clientSettings.vessel_clients ?? {}) as Record<string, string>;
        const needsReport = record.turns.some((turn: TurnInput) =>
          (turn.vessels ?? []).some((vessel) => clients[vessel as string] === "CBO")
        );
        if (needsReport) {
          return json({ error: "O relatorio de atividades e obrigatorio para embarcacoes do cliente CBO." }, 400);
        }
      }
      if (
        session.role === "colaborador" &&
        record.turns.some((turn: TurnInput) => turn.vessels?.length !== 1)
      ) {
        return json({ error: "Informe somente uma embarcacao por turno." }, 400);
      }
      if (session.role === "colaborador" && record.date > saoPauloDate()) {
        return json({ error: "Colaborador nao pode registrar diaria em data futura." }, 403);
      }
      const { error } = await supabase.from("app_diary_records").insert({
        id: record.id,
        work_date: record.date,
        technician: record.technician,
        payload: record,
      });
      if (error) throw error;
      return json({ record, report: await attachReportOrRollback(record, reportInput, reportBytes, session.name) }, 201);
    }

    if (request.method === "POST" && action === "request") {
      const session = await requireSession(request, ["colaborador", "supervisor", "admin"]);
      const body = await readBody(request);
      const editRequest = body.request;
      if (!editRequest?.id || !editRequest?.recordId) {
        return json({ error: "Solicitacao invalida." }, 400);
      }
      if (session.role === "colaborador" && editRequest.technician !== session.name) {
        return json({ error: "Solicitacao nao autorizada." }, 403);
      }
      if (!isValidRecord(editRequest.proposedRecord)) {
        return json({ error: "Registro proposto invalido." }, 400);
      }
      if (
        session.role === "colaborador" &&
        editRequest.proposedRecord.date > saoPauloDate()
      ) {
        return json({ error: "Colaborador nao pode solicitar uma data futura." }, 403);
      }
      const updatedRecord = {
        ...editRequest.originalRecord,
        status: "Solicitacao enviada",
      };
      const [{ error: requestError }, { error: recordError }] = await Promise.all([
        supabase.from("app_edit_requests").insert({
          id: editRequest.id,
          record_id: editRequest.recordId,
          technician: editRequest.technician,
          status: editRequest.status,
          payload: editRequest,
        }),
        supabase
          .from("app_diary_records")
          .update({ payload: updatedRecord, updated_at: new Date().toISOString() })
          .eq("id", editRequest.recordId),
      ]);
      if (requestError) throw requestError;
      if (recordError) throw recordError;
      return json({ request: editRequest });
    }

    if (request.method === "GET" && action === "availability") {
      const session = await requireSession(request, ["colaborador", "supervisor", "admin"]);
      const month = url.searchParams.get("month") ?? "";
      const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
      if (!match) return json({ error: "Mes invalido." }, 400);
      const lastDay = new Date(Date.UTC(Number(match[1]), Number(match[2]), 0)).getUTCDate();
      const { data, error } = await fetchAllRows(() => {
        const query = supabase
          .from("app_availability")
          .select("technician,work_date,choice")
          .gte("work_date", `${month}-01`)
          .lte("work_date", `${month}-${String(lastDay).padStart(2, "0")}`)
          .order("work_date")
          .order("technician");
        return session.role === "colaborador" ? query.eq("technician", session.name) : query;
      });
      if (error) throw error;
      return json({
        entries: (data ?? []).map((row) => ({
          technician: row.technician,
          date: row.work_date,
          choice: row.choice,
        })),
      });
    }

    if (request.method === "PUT" && action === "availability") {
      const session = await requireSession(request, ["colaborador"]);
      const body = await readBody(request);
      if (typeof body.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.date) || Number.isNaN(Date.parse(body.date))) {
        return json({ error: "Data invalida." }, 400);
      }
      if (body.date < saoPauloDate()) {
        return json({ error: "Nao e possivel alterar a disponibilidade de datas passadas." }, 400);
      }
      if (body.choice === null) {
        const { error } = await supabase
          .from("app_availability")
          .delete()
          .eq("technician", session.name)
          .eq("work_date", body.date);
        if (error) throw error;
        return json({ ok: true });
      }
      if (!["Diurno", "Noturno", "Ambos", "Indisponivel"].includes(body.choice)) {
        return json({ error: "Opcao de disponibilidade invalida." }, 400);
      }
      const { error } = await supabase.from("app_availability").upsert({
        technician: session.name,
        work_date: body.date,
        choice: body.choice,
        updated_at: new Date().toISOString(),
      });
      if (error) throw error;
      return json({ ok: true });
    }

    if (request.method === "POST" && action === "record-report") {
      const session = await requireSession(request, ["colaborador", "supervisor", "admin"]);
      const body = await readBody(request);
      const validation = validateReportFile(body.fileName, body.mimeType, body.dataUrl);
      if (typeof validation === "string") return json({ error: validation }, 400);
      const { data: record, error: recordError } = await supabase
        .from("app_diary_records")
        .select("id,technician")
        .eq("id", body.recordId ?? "")
        .maybeSingle();
      if (recordError) throw recordError;
      if (!record) return json({ error: "Registro nao encontrado." }, 404);
      if (session.role === "colaborador" && record.technician !== session.name) {
        return json({ error: "Voce so pode anexar relatorio aos seus proprios registros." }, 403);
      }
      const meta = await saveDiaryReport(record.id, record.technician, body, validation.bytes, session.name);
      return json({ report: meta }, 201);
    }

    if (request.method === "GET" && action === "record-report") {
      const session = await requireSession(request);
      const recordId = url.searchParams.get("id");
      if (!recordId) return json({ error: "Registro nao informado." }, 400);
      const { data, error } = await supabase
        .from("app_diary_reports")
        .select("technician,file_name,mime_type,size,uploaded_at,uploaded_by,data,storage_path")
        .eq("record_id", recordId)
        .maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "Relatorio nao encontrado." }, 404);
      if (session.role === "colaborador" && data.technician !== session.name) {
        return json({ error: "Acesso nao autorizado." }, 403);
      }
      const dataUrl = await readDiaryReportData(data);
      return json({
        report: {
          fileName: data.file_name,
          mimeType: data.mime_type,
          size: data.size,
          uploadedAt: data.uploaded_at,
          uploadedBy: data.uploaded_by,
          dataUrl,
        },
      });
    }

    if (request.method === "POST" && action === "reimbursement") {
      const session = await requireSession(request, ["colaborador"]);
      const body = await readBody(request);
      const reimbursementRequest = body.request as ReimbursementInput | undefined;
      if (reimbursementRequest) reimbursementRequest.technician = session.name;
      if (!isValidReimbursement(reimbursementRequest)) {
        return json({ error: "Solicitacao de reembolso invalida." }, 400);
      }
      const total = reimbursementRequest!.receipts!.reduce((sum, receipt) => sum + (receipt.value ?? 0), 0);
      const finalRequest = { ...reimbursementRequest, total, createdAt: new Date().toISOString() };
      const { error } = await supabase.from("app_reimbursement_requests").insert({
        id: finalRequest.id,
        technician: finalRequest.technician,
        total,
        payload: finalRequest,
      });
      if (error) throw error;
      return json({ request: finalRequest }, 201);
    }

    if (request.method === "POST" && action === "schedule") {
      const session = await requireSession(request, ["supervisor", "admin"]);
      const body = await readBody(request);
      const scheduleRecord = body.scheduleRecord;
      if (!isValidScheduleRecord(scheduleRecord)) {
        return json({ error: "Agendamento invalido." }, 400);
      }
      const { error } = await supabase.from("app_schedule_records").insert({
        id: scheduleRecord.id,
        scheduled_at: scheduleRecord.scheduledAt,
        vessel: scheduleRecord.vessel,
        os_number: scheduleRecord.osNumber,
        status: scheduleRecord.status,
        service_type: scheduleRecord.serviceType,
        payload: { ...scheduleRecord, createdBy: scheduleRecord.createdBy || session.name },
      });
      if (error) throw error;
      return json({ scheduleRecord: { ...scheduleRecord, createdBy: scheduleRecord.createdBy || session.name } }, 201);
    }

    if (request.method === "PATCH" && action === "schedule") {
      await requireSession(request, ["supervisor", "admin"]);
      const body = await readBody(request);
      const scheduleRecord = body.scheduleRecord;
      if (!isValidScheduleRecord(scheduleRecord)) {
        return json({ error: "Agendamento invalido." }, 400);
      }
      const { data: existing, error: existingError } = await supabase
        .from("app_schedule_records")
        .select("id")
        .eq("id", scheduleRecord.id)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) return json({ error: "Agendamento nao encontrado." }, 404);
      const { error } = await supabase
        .from("app_schedule_records")
        .update({
          scheduled_at: scheduleRecord.scheduledAt,
          vessel: scheduleRecord.vessel,
          os_number: scheduleRecord.osNumber,
          status: scheduleRecord.status,
          service_type: scheduleRecord.serviceType,
          payload: scheduleRecord,
          updated_at: new Date().toISOString(),
        })
        .eq("id", scheduleRecord.id);
      if (error) throw error;
      return json({ scheduleRecord });
    }

    if (request.method === "PATCH" && action === "schedule-status") {
      const session = await requireSession(request, ["supervisor", "admin"]);
      const body = await readBody(request);
      if (!body.id || !["Programado", "Em andamento", "Concluído", "Cancelado"].includes(body.status)) {
        return json({ error: "Status de agendamento invalido." }, 400);
      }
      if (!body.observation?.trim()) {
        return json({ error: "Informe a observacao da mudanca de status." }, 400);
      }
      const { data: stored, error: findError } = await supabase
        .from("app_schedule_records")
        .select("payload")
        .eq("id", body.id)
        .maybeSingle();
      if (findError) throw findError;
      if (!stored) return json({ error: "Agendamento nao encontrado." }, 404);
      const beforeRecord = stored.payload as ScheduleInput & { changeHistory?: unknown[] };
      const scheduleRecord = {
        ...beforeRecord,
        status: body.status,
        changeHistory: [
          ...(Array.isArray(beforeRecord.changeHistory) ? beforeRecord.changeHistory : []),
          createScheduleLog(
            "Status",
            `Status alterado de ${beforeRecord.status} para ${body.status}.`,
            body.observation,
            session.name,
            { ...beforeRecord, status: body.status },
            beforeRecord,
          ),
        ],
      };
      const { error } = await supabase
        .from("app_schedule_records")
        .update({
          status: body.status,
          payload: scheduleRecord,
          updated_at: new Date().toISOString(),
        })
        .eq("id", body.id);
      if (error) throw error;
      return json({ scheduleRecord });
    }

    if (request.method === "DELETE" && action === "schedule") {
      await requireSession(request, ["supervisor", "admin"]);
      const id = url.searchParams.get("id");
      if (!id) return json({ error: "Programacao invalida." }, 400);
      const { data: existing, error: existingError } = await supabase
        .from("app_schedule_records")
        .select("id")
        .eq("id", id)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) return json({ error: "Programacao nao encontrada." }, 404);
      const { error } = await supabase
        .from("app_schedule_records")
        .delete()
        .eq("id", id);
      if (error) throw error;
      return json({ ok: true });
    }

    if (request.method === "PATCH" && action === "record") {
      await requireSession(request, ["admin"]);
      const body = await readBody(request);
      const record = body.record;
      if (!isValidRecord(record)) {
        return json({ error: "Registro invalido." }, 400);
      }
      const { data: existing, error: existingError } = await supabase
        .from("app_diary_records")
        .select("id")
        .eq("id", record.id)
        .maybeSingle();
      if (existingError) throw existingError;
      if (!existing) return json({ error: "Registro nao encontrado." }, 404);

      const { data: pendingRequests, error: pendingError } = await supabase
        .from("app_edit_requests")
        .select("id,payload")
        .eq("record_id", record.id)
        .eq("status", "Pendente");
      if (pendingError) throw pendingError;

      const updatedAt = new Date().toISOString();
      const nextRecord = { ...record, status: "Corrigido" };
      const { error: recordError } = await supabase
        .from("app_diary_records")
        .update({
          work_date: nextRecord.date,
          technician: nextRecord.technician,
          payload: nextRecord,
          updated_at: updatedAt,
        })
        .eq("id", nextRecord.id);
      if (recordError) throw recordError;

      await Promise.all((pendingRequests ?? []).map(async (pending) => {
        const { error } = await supabase
          .from("app_edit_requests")
          .update({
            status: "Rejeitada",
            payload: { ...pending.payload, status: "Rejeitada" },
            updated_at: updatedAt,
          })
          .eq("id", pending.id);
        if (error) throw error;
      }));

      return json({
        record: nextRecord,
        rejectedRequestIds: (pendingRequests ?? []).map((pending) => pending.id),
      });
    }

    if (request.method === "DELETE" && action === "record") {
      await requireSession(request, ["admin", "supervisor"]);
      const id = url.searchParams.get("id");
      if (!id) return json({ error: "Identificador do registro nao informado." }, 400);
      const { data: storedReport } = await supabase
        .from("app_diary_reports")
        .select("storage_path")
        .eq("record_id", id)
        .maybeSingle();
      const { data, error } = await supabase
        .from("app_diary_records")
        .delete()
        .eq("id", id)
        .select("id")
        .maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "Registro nao encontrado." }, 404);
      if (storedReport?.storage_path) {
        await supabase.storage.from(REPORT_BUCKET).remove([storedReport.storage_path]);
      }
      return json({ ok: true, id });
    }

    if (request.method === "PATCH" && action === "request-status") {
      await requireSession(request, ["supervisor", "admin"]);
      const body = await readBody(request);
      const { data: stored, error: findError } = await supabase
        .from("app_edit_requests")
        .select("payload")
        .eq("id", body.id)
        .single();
      if (findError) throw findError;
      const editRequest = stored.payload;
      const nextRequest = { ...editRequest, status: body.status };
      const nextRecord = body.status === "Aprovada"
        ? { ...editRequest.proposedRecord, status: "Corrigido" }
        : { ...editRequest.originalRecord, status: "Registrado" };
      const [{ error: requestError }, { error: recordError }] = await Promise.all([
        supabase
          .from("app_edit_requests")
          .update({
            status: body.status,
            payload: nextRequest,
            updated_at: new Date().toISOString(),
          })
          .eq("id", body.id),
        supabase
          .from("app_diary_records")
          .update({ payload: nextRecord, updated_at: new Date().toISOString() })
          .eq("id", editRequest.recordId),
      ]);
      if (requestError) throw requestError;
      if (recordError) throw recordError;
      return json({ request: nextRequest, record: nextRecord });
    }

    if (request.method === "PUT" && action === "settings") {
      const session = await requireSession(request, ["supervisor", "admin"]);
      const body = await readBody(request);
      const settings = body.settings;
      if (
        !Array.isArray(settings?.technicians) ||
        !Array.isArray(settings?.vessels) ||
        !Array.isArray(settings?.serviceRegions) ||
        settings.serviceRegions.some((region: { id?: string; name?: string; posts?: string[] }) =>
          !region?.id || !region?.name?.trim() || !Array.isArray(region.posts)
        )
      ) {
        return json({ error: "Configuracoes invalidas." }, 400);
      }
      const hasContacts = settings.technicianContacts !== undefined;
      const hasSupports = settings.cboSupports !== undefined;
      const hasClients = settings.vesselClients !== undefined;
      if (
        hasClients &&
        (typeof settings.vesselClients !== "object" ||
          settings.vesselClients === null ||
          Array.isArray(settings.vesselClients) ||
          Object.values(settings.vesselClients).some((client) => !["CBO", "DOF"].includes(client as string)))
      ) {
        return json({ error: "Clientes das embarcacoes invalidos." }, 400);
      }
      if (
        hasContacts &&
        (typeof settings.technicianContacts !== "object" ||
          settings.technicianContacts === null ||
          Array.isArray(settings.technicianContacts) ||
          Object.values(settings.technicianContacts).some((phone) =>
            typeof phone !== "string" || (phone !== "" && !isValidPhone(phone))
          ))
      ) {
        return json({ error: "Contatos dos tecnicos invalidos." }, 400);
      }
      if (
        hasSupports &&
        (!Array.isArray(settings.cboSupports) ||
          settings.cboSupports.some((item: { id?: string; name?: string; contact?: string }) =>
            !item?.id || !item?.name?.trim() || !isValidPhone(item.contact)
          ))
      ) {
        return json({ error: "Suportes invalidos." }, 400);
      }
      if (session.role === "admin" && !Array.isArray(settings.accessAccounts)) {
        return json({ error: "Contas de acesso invalidas." }, 400);
      }
      const { error: settingsError } = await supabase
        .from("app_settings")
        .update({
          technicians: settings.technicians,
          vessels: settings.vessels,
          service_regions: settings.serviceRegions,
          ...(hasContacts ? { technician_contacts: settings.technicianContacts } : {}),
          ...(hasSupports ? { cbo_supports: settings.cboSupports } : {}),
          ...(hasClients ? { vessel_clients: settings.vesselClients } : {}),
          ...(session.role === "admin"
            ? { allow_selfie_deletion: settings.allowSelfieDeletion }
            : {}),
          updated_at: new Date().toISOString(),
        })
        .eq("id", true);
      if (settingsError) throw settingsError;

      if (session.role === "admin") {
        const ids = settings.accessAccounts.map((account: { id: string }) => account.id);
        const { data: currentAccounts, error: currentAccountsError } = await supabase
          .from("app_access_accounts")
          .select("id");
        if (currentAccountsError) throw currentAccountsError;
        const removedIds = (currentAccounts ?? [])
          .map((account) => account.id)
          .filter((id) => !ids.includes(id));
        if (removedIds.length) {
          const { error: deleteError } = await supabase
            .from("app_access_accounts")
            .delete()
            .in("id", removedIds);
          if (deleteError) throw deleteError;
        }
        for (const account of settings.accessAccounts) {
          const { error } = await supabase.rpc("set_app_access_account", {
            account_id: account.id,
            account_role: account.role,
            account_name: account.name,
            account_username: account.username,
            account_password: account.password ?? "",
            account_active: account.active,
          });
          if (error) throw error;
        }
      }
      return json({ settings: await getSettings(session.role === "admin") });
    }

    if (request.method === "GET" && action === "selfies") {
      await requireSession(request, ["admin"]);
      const { data, error } = await supabase
        .from("app_selfies")
        .select("id,technician,image_data,captured_at")
        .order("captured_at", { ascending: false })
        .limit(100);
      if (error) throw error;
      return json({
        selfies: (data ?? []).map((selfie) => ({
          id: selfie.id,
          technician: selfie.technician,
          imageData: selfie.image_data,
          capturedAt: selfie.captured_at,
        })),
      });
    }

    if (request.method === "DELETE" && action === "selfie") {
      await requireSession(request, ["admin"]);
      const { data: settings, error: settingsError } = await supabase
        .from("app_settings")
        .select("allow_selfie_deletion")
        .eq("id", true)
        .single();
      if (settingsError) throw settingsError;
      if (!settings.allow_selfie_deletion) {
        return json({ error: "Exclusao de fotos desabilitada." }, 403);
      }
      const id = url.searchParams.get("id");
      const { error } = await supabase.from("app_selfies").delete().eq("id", id);
      if (error) throw error;
      return json({ ok: true });
    }

    return json({ error: "Rota nao encontrada." }, 404);
  } catch (error) {
    if (error instanceof Response) {
      return new Response(await error.text(), {
        status: error.status,
        headers: { ...corsHeaders, "Content-Type": "text/plain" },
      });
    }
    console.error(error);
    return json({ error: "Falha interna ao processar a solicitacao." }, 500);
  }
});

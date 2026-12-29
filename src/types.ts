export type Role = "colaborador" | "supervisor" | "financeiro" | "admin";
export type Shift = "Diurno" | "Noturno" | "Não informado";
export type Activity = "Area" | "ADM" | "Não informado";
export type RecordStatus = "Registrado" | "Solicitacao enviada" | "Corrigido";
export type RequestStatus = "Pendente" | "Aprovada" | "Rejeitada";
export type ScheduleStatus = "Programado" | "Em andamento" | "Concluído" | "Cancelado";
export type ScheduleDisplayStatus = ScheduleStatus | "Cancelado parcial" | "Cancelado total";
export type ScheduleServiceType = "Operacional" | "DOC&CON" | "Base";

export interface AuthUser {
  role: Role;
  name: string;
  username?: string;
  selfieSessionId?: string;
  sessionToken?: string;
}

export interface SelfieRecord {
  id: string;
  technician: string;
  imageData: string;
  capturedAt: string;
}

export interface AccessAccount {
  id: string;
  role: Exclude<Role, "colaborador">;
  name: string;
  username: string;
  password: string;
  active: boolean;
}

export interface ServiceRegion {
  id: string;
  name: string;
  posts: string[];
}

export interface SupportContact {
  id: string;
  name: string;
  contact: string;
}

export interface SystemSettings {
  technicians: string[];
  technicianContacts: Record<string, string>;
  cboSupports: SupportContact[];
  vesselClients: Record<string, string>;
  vessels: string[];
  accessAccounts: AccessAccount[];
  allowSelfieDeletion: boolean;
  serviceRegions: ServiceRegion[];
}

export interface TurnEntry {
  shift: Shift;
  activity: Activity;
  vessels: string[];
}

export interface DiaryReport {
  fileName: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
  uploadedBy: string;
}

export interface DiaryRecord {
  id: string;
  date: string;
  technician: string;
  turns: TurnEntry[];
  notes: string;
  status: RecordStatus;
  createdAt: string;
  selfieSessionId?: string;
  report?: DiaryReport;
}

export interface EditRequest {
  id: string;
  recordId: string;
  technician: string;
  date: string;
  reason: string;
  originalRecord: DiaryRecord;
  proposedRecord: DiaryRecord;
  status: RequestStatus;
  createdAt: string;
}

export interface ScheduleContact {
  id: string;
  name: string;
  contact: string;
  inTraining?: boolean;
  cancelled?: boolean;
}

export interface ScheduleExpense {
  id: string;
  description: string;
  value: number;
}

export interface ScheduleProgramTurn {
  shift: "Diurno" | "Noturno";
  timeRange: string;
}

export interface ScheduleChangeSnapshot {
  vessel: string;
  scheduledAt: string;
  endDate?: string;
  osNumber: string;
  serviceType: ScheduleServiceType;
  status: ScheduleStatus;
  region: string;
  post: string;
  dayTsts: ScheduleContact[];
  nightTsts: ScheduleContact[];
  cboSupports: ScheduleContact[];
  programs: ScheduleProgramTurn[];
  expenses?: ScheduleExpense[];
}

export interface ScheduleChangeLog {
  id: string;
  type: "Criação" | "Edição" | "Status" | "Arquivamento";
  summary: string;
  observation: string;
  changedAt: string;
  changedBy: string;
  before?: ScheduleChangeSnapshot;
  after: ScheduleChangeSnapshot;
}

export interface ScheduleRecord {
  id: string;
  vessel: string;
  scheduledAt: string;
  endDate?: string;
  osNumber: string;
  serviceType: ScheduleServiceType;
  status: ScheduleStatus;
  region: string;
  post: string;
  dayTsts: ScheduleContact[];
  nightTsts: ScheduleContact[];
  cboSupports: ScheduleContact[];
  programs: ScheduleProgramTurn[];
  expenses?: ScheduleExpense[];
  createdAt: string;
  createdBy: string;
  archived?: boolean;
  archivedAt?: string;
  archivedBy?: string;
  changeHistory?: ScheduleChangeLog[];
}

export interface ReimbursementReceipt {
  id: string;
  imageData: string;
  fileName?: string;
  value: number;
}

export interface ReimbursementRequest {
  id: string;
  technician: string;
  receipts: ReimbursementReceipt[];
  total: number;
  notes?: string;
  createdAt: string;
}

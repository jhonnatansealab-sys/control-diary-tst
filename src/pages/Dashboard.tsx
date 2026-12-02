import {
  ArrowRight,
  CalendarCheck,
  CheckCircle2,
  Clock3,
  FilePenLine,
  Plus,
  Trophy,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { SearchableSelect } from "../components/SearchableSelect";
import type { AuthUser, DiaryRecord, EditRequest, SystemSettings } from "../types";

interface DashboardProps {
  user: AuthUser;
  records: DiaryRecord[];
  requests: EditRequest[];
  settings: SystemSettings;
}

function normalizeText(value: string) {
  return value.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

interface RankingRow {
  technician: string;
  count: number;
  position: number;
  vessels: [string, number][];
}

export function Dashboard({ user, records, requests, settings }: DashboardProps) {
  const [nameFilter, setNameFilter] = useState("");
  const [vesselFilter, setVesselFilter] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [detail, setDetail] = useState<string | null>(null);
  const now = new Date();
  const today = new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
  const headingDate = new Intl.DateTimeFormat("pt-BR", {
    weekday: "long",
    day: "2-digit",
    month: "long",
  })
    .format(now)
    .toUpperCase();
  const visibleRecords =
    user.role === "colaborador"
      ? records.filter((record) => record.technician === user.name)
      : records;
  const visibleRequests = user.role === "colaborador"
    ? requests.filter((request) => request.technician === user.name)
    : requests;
  const pending = visibleRequests.filter((request) => request.status === "Pendente").length;
  const doubles = visibleRecords.filter((record) => record.turns.length === 2).length;
  const firstName = user.name.split(" ")[0];

  // Each diary counts as one attendance. With a vessel filter, only diaries that list that vessel count.
  const { ranking, total } = useMemo(() => {
    const nameTerm = normalizeText(nameFilter.trim());
    const vesselTerm = normalizeText(vesselFilter.trim());
    const counts = new Map<string, number>();
    const vesselCounts = new Map<string, Map<string, number>>();
    let attendances = 0;
    visibleRecords.forEach((record) => {
      if (from && record.date < from) return;
      if (to && record.date > to) return;
      if (nameTerm && !normalizeText(record.technician).includes(nameTerm)) return;
      if (
        vesselTerm &&
        !record.turns.some((turn) => turn.vessels.some((vessel) => normalizeText(vessel).includes(vesselTerm)))
      ) return;
      counts.set(record.technician, (counts.get(record.technician) ?? 0) + 1);
      const perVessel = vesselCounts.get(record.technician) ?? new Map<string, number>();
      const seen = new Set(record.turns.flatMap((turn) => turn.vessels).filter((vessel) => !vesselTerm || normalizeText(vessel).includes(vesselTerm)));
      seen.forEach((vessel) => perVessel.set(vessel, (perVessel.get(vessel) ?? 0) + 1));
      vesselCounts.set(record.technician, perVessel);
      attendances += 1;
    });
    const sorted = [...counts.entries()].sort(
      ([nameA, countA], [nameB, countB]) => countB - countA || nameA.localeCompare(nameB, "pt-BR"),
    );
    const rows: RankingRow[] = sorted.map(([technician, count], index) => ({
      technician,
      count,
      vessels: [...(vesselCounts.get(technician) ?? [])].sort(([a, x], [b, y]) => y - x || a.localeCompare(b, "pt-BR")),
      position: index > 0 && sorted[index - 1][1] === count ? 0 : index + 1,
    }));
    // Tied TSTs share the position of the first one in the tie.
    rows.forEach((row, index) => {
      if (row.position === 0) row.position = rows[index - 1].position;
    });
    return { ranking: rows, total: attendances };
  }, [visibleRecords, nameFilter, vesselFilter, from, to]);
  const topCount = ranking[0]?.count ?? 0;
  const detailRow = ranking.find((row) => row.technician === detail) ?? null;
  const hasFilters = !!(nameFilter || vesselFilter || from || to);

  return (
    <>
      <section className="page-heading heading-with-action">
        <div>
          <span className="eyebrow">{headingDate}</span>
          <h1>Ola, {firstName}</h1>
          <p>
            {user.role === "colaborador"
              ? "Registre sua jornada e acompanhe suas diarias."
              : "Acompanhe os registros e pendencias da equipe."}
          </p>
        </div>
        <Link to="/novo" className="button button-primary">
          <Plus size={19} />
          Registrar diaria
        </Link>
      </section>

      <section className="stats-grid">
        <article className="stat-card">
          <span className="stat-icon teal"><CalendarCheck size={22} /></span>
          <div><strong>{visibleRecords.length}</strong><span>Registros recentes</span></div>
          <small className="positive">Historico disponivel</small>
        </article>
        <article className="stat-card">
          <span className="stat-icon amber"><Clock3 size={22} /></span>
          <div><strong>{pending}</strong><span>Edicoes pendentes</span></div>
          <small>{user.role === "colaborador" ? "Aguardando supervisor" : "Requerem sua analise"}</small>
        </article>
        <article className="stat-card">
          <span className="stat-icon blue"><CheckCircle2 size={22} /></span>
          <div><strong>{visibleRecords.filter((record) => record.date === today).length}</strong><span>Registros hoje</span></div>
          <small>Atualizado agora</small>
        </article>
        <article className="stat-card">
          <span className="stat-icon purple"><FilePenLine size={22} /></span>
          <div><strong>{doubles}</strong><span>Dobras registradas</span></div>
          <small>Dois turnos vinculados</small>
        </article>
      </section>

      <section className="panel">
        <div className="panel-header">
          <div>
            <h2>Ranking de atendimentos</h2>
            <p>
              {total} {total === 1 ? "atendimento" : "atendimentos"} · {ranking.length} {ranking.length === 1 ? "TST" : "TSTs"}
              {hasFilters ? " (com filtros)" : ""}
            </p>
          </div>
          <Link to="/registros" className="text-link">Ver registros <ArrowRight size={16} /></Link>
        </div>
        <div className="ranking-filters">
          <label className="field">
            <span>TST</span>
            <SearchableSelect
              value={nameFilter}
              onChange={setNameFilter}
              options={settings.technicians}
              placeholder="Todos os TSTs"
              allowCustom
            />
          </label>
          <label className="field">
            <span>Embarcação</span>
            <SearchableSelect
              value={vesselFilter}
              onChange={setVesselFilter}
              options={settings.vessels}
              placeholder="Todas as embarcações"
              allowCustom
            />
          </label>
          <label className="field">
            <span>De</span>
            <input type="date" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} />
          </label>
          <label className="field">
            <span>Até</span>
            <input type="date" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} />
          </label>
          <button
            type="button"
            className="button button-secondary ranking-clear"
            disabled={!hasFilters}
            onClick={() => {
              setNameFilter("");
              setVesselFilter("");
              setFrom("");
              setTo("");
            }}
          >
            Limpar filtros
          </button>
        </div>
        <div className="ranking-list">
          {ranking.map((row) => (
            <button
              type="button"
              className={`ranking-row ${row.position <= 3 ? `ranking-top-${row.position}` : ""}`}
              key={row.technician}
              onClick={() => setDetail(row.technician)}
              title="Ver atendimentos por embarcação"
            >
              <span className="ranking-position">
                {row.position <= 3 ? <Trophy size={16} /> : null}
                {row.position}º
              </span>
              <strong className="ranking-name">{row.technician}</strong>
              <div className="ranking-bar" aria-hidden="true">
                <span style={{ width: `${topCount ? (row.count / topCount) * 100 : 0}%` }} />
              </div>
              <span className="ranking-count"><b>{row.count}</b> {row.count === 1 ? "atendimento" : "atendimentos"}</span>
            </button>
          ))}
          {!ranking.length && <div className="schedule-empty">Nenhum atendimento encontrado para estes filtros.</div>}
        </div>
      </section>

      {detailRow && (
        <div className="modal-backdrop" onClick={() => setDetail(null)}>
          <section className="modal ranking-modal" onClick={(event) => event.stopPropagation()}>
            <div className="modal-header">
              <div>
                <span className="eyebrow">ATENDIMENTOS POR EMBARCAÇÃO</span>
                <h2>{detailRow.technician}</h2>
                <p>{detailRow.count} {detailRow.count === 1 ? "atendimento" : "atendimentos"} no total</p>
              </div>
              <button className="icon-button" type="button" onClick={() => setDetail(null)}><X size={20} /></button>
            </div>
            <div className="ranking-vessels">
              {detailRow.vessels.map(([vessel, count]) => (
                <div className="ranking-vessel" key={vessel}>
                  <span>{vessel}</span>
                  <strong>{count}x</strong>
                </div>
              ))}
              {!detailRow.vessels.length && <div className="schedule-empty">Nenhuma embarcação informada.</div>}
            </div>
            <div className="form-actions">
              <button className="button button-secondary" type="button" onClick={() => setDetail(null)}>Fechar</button>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

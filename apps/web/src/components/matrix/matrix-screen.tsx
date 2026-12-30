"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatDistance, sameMeters, splitChoices } from "@/lib/distances";
import { BLOCK_LABEL, COURSE_LABEL, SHIFT_LABEL, displayTitle, strokeLabel } from "@/lib/labels";
import { formatSendOff } from "@/lib/send-off";
import { formatMeters, siteRaces, workoutMeters } from "@/lib/rankings";
import {
  INTENSITY_LABEL,
  WORKOUT_STROKE_LABEL,
  flattenInner,
  flatRepNumber,
  formatGear,
  formatParts,
  formatSet,
  innerCount,
  needsClockTime,
  sendOffFor,
  splitRepNumber,
  totalReps,
} from "@/lib/set";
import { actions, emptyParts, useAppState } from "@/lib/store";
import { useRecordPredictions } from "@/lib/ml/use-record-predictions";
import { sessionFor } from "@/lib/heart-rate";
import { isTimeComplete, isTimeConfirmed } from "@/lib/time-save";
import { pushToast } from "@/lib/toast";
import {
  canAcceptSecondsDigit,
  clockStartField,
  commitClockParts,
  formatTimeAsWritten,
  hasClockTime,
  isEmptyParts,
  isSubMinuteDistance,
  isValidSeconds,
  padClockDigit,
  partsFromNumbers,
} from "@/lib/swim-time";
import type { CellRef, HrSession, Stroke, TimeLog, TimeParts, WorkoutBlock } from "@/lib/types";
import { AthletePicker } from "@/components/matrix/athlete-picker";
import { HistoryStatus } from "@/components/ui/history-status";
import { IconBack, IconMinus, IconPlus } from "@/components/ui/icons";
import { OfflinePill } from "@/components/ui/offline-pill";
import { SwimKeyboard } from "@/components/matrix/swim-keyboard";
import { useT } from "@/i18n/provider";

type Field = 0 | 1 | 2;
// How long "Desfazer" stays offered after "Apagar tempo"; the delete is only sent after it.
const UNDO_MS = 5000;
const FIELDS: Array<keyof TimeParts> = ["mm", "ss", "cc"];

function haptic(ms = 12) {
  if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(ms);
}

function cellKey(athleteId: string, rep: number) {
  return `${athleteId}:${rep}`;
}

function logHasTime(log: TimeLog | undefined): boolean {
  if (!log) return false;
  return hasClockTime(log.mm, log.ss, log.cc) || (log.splits ?? []).some((split) => hasClockTime(split.mm, split.ss, split.cc));
}

function partsFromLog(log: TimeLog | undefined, splitAt: number | null): TimeParts {
  if (!log) return emptyParts();
  if (splitAt == null) {
    if (!hasClockTime(log.mm, log.ss, log.cc)) return emptyParts();
    return partsFromNumbers(log.mm, log.ss, log.cc, log.precisionCs);
  }
  const split = (log.splits ?? []).find((item) => sameMeters(item.atM, splitAt));
  if (!split) return emptyParts();
  return partsFromNumbers(split.mm, split.ss, split.cc);
}

export function MatrixScreen() {
  const t = useT();
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { athletes, workouts, timeLogs, hrSessions, competitions, meetEntries, meetResults, raceSessions, seasonPlans, historyLoaded } = useAppState();
  const races = useMemo(() => siteRaces(athletes, { competitions, meetEntries, meetResults, raceSessions }), [athletes, competitions, meetEntries, meetResults, raceSessions]);
  const seedWorkout = workouts.find((item) => item.id === params.id);
  const dayWorkouts = useMemo(
    () =>
      workouts
        .filter((item) => item.date === seedWorkout?.date)
        .slice()
        .sort((a, b) => a.shift.localeCompare(b.shift) || a.title.localeCompare(b.title)),
    [workouts, seedWorkout?.date],
  );
  const [workoutId, setWorkoutId] = useState(params.id);
  const workout = workouts.find((item) => item.id === workoutId) ?? seedWorkout;
  const defaultBlock = workout?.blocks.find((block) => block.type === "main") ?? workout?.blocks[0];
  const [blockId, setBlockId] = useState(defaultBlock?.id ?? "");
  const block = workout?.blocks.find((item) => item.id === blockId) ?? defaultBlock;
  const [round, setRound] = useState(1);
  const [cell, setCell] = useState<CellRef | null>(null);
  const [parts, setParts] = useState<TimeParts>(emptyParts());
  const [field, setField] = useState<Field>(0);
  const [invalid, setInvalid] = useState(false);
  const [picker, setPicker] = useState(false);
  const [splitAt, setSplitAt] = useState<number | null>(null);
  const [stroke, setStroke] = useState<Stroke | "">("free");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");
  const [keyboardOpen, setKeyboardOpen] = useState(true);
  const bootstrapped = useRef(false);
  const overwritePosRef = useRef<number | null>(null);
  const partsRef = useRef(parts);
  const fieldRef = useRef<Field>(0);
  const splitAtRef = useRef(splitAt);
  const cellRef = useRef(cell);
  const workoutIdRef = useRef(workout?.id);
  const strokeRef = useRef(stroke);
  const saveChain = useRef(Promise.resolve());
  const saveErrors = useRef(0);
  workoutIdRef.current = workout?.id;
  // Before any time of this session exists, store what the models predict for it (prediction ledger).
  // The same plans and race sessions the network model's training rows are built with (use-rede-sync.ts).
  useRecordPredictions(workout, { athletes, workouts, timeLogs, races, plans: seasonPlans, raceSessions, historyLoaded });

  const present = workout ? athletes.filter((athlete) => workout.athleteIds.includes(athlete.id)) : [];
  const presentIds = present.map((athlete) => athlete.id);
  const inners = block ? flattenInner(block, round) : [];
  const innerReps = inners.length;
  const rounds = block?.rounds ?? 1;
  // Aquecimento and soltar are never timed, whatever the intensity set inside them.
  const timesAllowed = block?.type === "main";

  useEffect(() => {
    if (!workout || !block || bootstrapped.current || presentIds.length === 0 || innerCount(block) === 0) return;
    if (block.type !== "main") {
      bootstrapped.current = true;
      return;
    }
    const first = firstEmptyCell(presentIds, block, timeLogs, workout.id);
    const split = splitRepNumber(first.repNumber, innerCount(block));
    const startField = clockStartField(flattenInner(block)[split.innerRep - 1]?.distanceM);
    const loaded = partsFromLog(findLog(timeLogs, workout.id, first), null);
    const bootStroke = findLog(timeLogs, workout.id, first)?.stroke || "free";
    setRound(split.round);
    setCell(first);
    cellRef.current = first;
    setField(startField);
    fieldRef.current = startField;
    setInvalid(false);
    setSplitAt(null);
    splitAtRef.current = null;
    partsRef.current = loaded;
    setParts(loaded);
    strokeRef.current = bootStroke;
    setStroke(bootStroke);
    overwritePosRef.current = logHasTime(findLog(timeLogs, workout.id, first)) ? startField * 2 : null;
    bootstrapped.current = true;
  }, [block, presentIds, timeLogs, workout]);

  const logsByCell = new Map<string, TimeLog>();
  if (workout && block) {
    for (const log of timeLogs) {
      if (log.workoutId !== workout.id || log.blockId !== block.id) continue;
      logsByCell.set(cellKey(log.athleteId, log.repNumber), log);
    }
  }

  const requiredReps = timesAllowed ? inners.filter((item) => needsClockTime(item.intensity, block?.type)).length * Math.max(1, rounds) : 0;
  const filled = timesAllowed
    ? [...logsByCell.values()].filter((log) => {
        if (!presentIds.includes(log.athleteId) || !logHasTime(log)) return false;
        const split = splitRepNumber(log.repNumber, innerReps || 1);
        const inner = inners[split.innerRep - 1];
        return inner ? needsClockTime(inner.intensity, block?.type) : true;
      }).length
    : 0;

  function queueSave(
    workoutId: string,
    currentCell: CellRef,
    currentParts: TimeParts,
    split: number | null,
    currentStroke: Stroke | "",
    immediate = false,
    undoMs?: number,
  ) {
    const distanceM = block
      ? flattenInner(block)[splitRepNumber(currentCell.repNumber, innerCount(block)).innerRep - 1]?.distanceM
      : undefined;
    const remote = actions
      .scheduleTimeSave(workoutId, currentCell, currentParts, split, currentStroke, { immediate, distanceM, undoMs })
      .catch(() => {
        saveErrors.current += 1;
      });
    saveChain.current = saveChain.current.catch(() => {}).then(() => remote);
    return remote;
  }

  function persistCurrent() {
    const currentCell = cellRef.current;
    const currentWorkoutId = workoutIdRef.current;
    if (!currentCell || !currentWorkoutId || !workout) return saveChain.current;
    const raw = partsRef.current;
    // Hundredths stay as typed ("4" is tenths, not "40"): the save reads the precision from them.
    const currentParts = { ...commitClockParts(raw), cc: raw.cc };
    partsRef.current = currentParts;
    if (raw.mm !== currentParts.mm || raw.ss !== currentParts.ss || raw.cc !== currentParts.cc) {
      setParts(currentParts);
    }
    if (!isEmptyParts(currentParts) && !isValidSeconds(currentParts.ss)) return saveChain.current;
    const existing = findLog(timeLogs, workout.id, currentCell);
    if (isEmptyParts(currentParts) && !logHasTime(existing)) return saveChain.current;
    const distanceM = block
      ? flattenInner(block)[splitRepNumber(currentCell.repNumber, innerCount(block)).innerRep - 1]?.distanceM
      : undefined;
    if (!isEmptyParts(currentParts) && !logHasTime(existing)) {
      const complete = isTimeConfirmed(raw, distanceM);
      if (!complete) return saveChain.current;
    }
    return queueSave(currentWorkoutId, currentCell, currentParts, splitAtRef.current, strokeRef.current, true);
  }

  async function flushTimes() {
    saveErrors.current = 0;
    persistCurrent();
    setSaving(true);
    setSaved("");
    try {
      // Flush first: a delete still in its undo window goes out now instead of holding "Guardar" for 5 s.
      await actions.flushAllTimeSaves();
      await saveChain.current.catch(() => undefined);
      await actions.flushAllTimeSaves();
      if (saveErrors.current > 0) {
        setSaved(t("Erro ao guardar"));
        window.setTimeout(() => setSaved(""), 3000);
        return;
      }
      setSaved(t("Guardado"));
      window.setTimeout(() => setSaved(""), 1800);
    } finally {
      setSaving(false);
    }
  }

  function removeAthleteFromMatrix(athleteId: string) {
    const workoutId = workoutIdRef.current;
    if (!workoutId) return;
    persistCurrent();
    if (cell?.athleteId === athleteId) {
      setCell(null);
      cellRef.current = null;
      setParts(emptyParts());
      partsRef.current = emptyParts();
    }
    void actions.removeAthleteFromWorkout(workoutId, athleteId);
  }

  useEffect(() => {
    return () => {
      void saveChain.current.then(() => persistCurrent());
    };
  }, []);

  function applyCell(next: CellRef, hydrate: boolean) {
    const sameCell =
      cellRef.current?.athleteId === next.athleteId &&
      cellRef.current?.blockId === next.blockId &&
      cellRef.current?.repNumber === next.repNumber;
    if (!sameCell) persistCurrent();
    if (sameCell) return;
    setCell(next);
    cellRef.current = next;
    setKeyboardOpen(true);
    const nextInner = block
      ? flattenInner(block)[splitRepNumber(next.repNumber, innerCount(block)).innerRep - 1]
      : undefined;
    const startField = clockStartField(nextInner?.distanceM);
    fieldRef.current = startField;
    setField(startField);
    setInvalid(false);
    setSplitAt(null);
    splitAtRef.current = null;
    if (block) setRound(splitRepNumber(next.repNumber, innerCount(block)).round);
    const nextLog = workout ? findLog(timeLogs, workout.id, next) : undefined;
    const nextStroke = nextLog?.stroke || "free";
    strokeRef.current = nextStroke;
    setStroke(nextStroke);
    if (!hydrate || !workout) {
      const blank = emptyParts();
      partsRef.current = blank;
      setParts(blank);
      overwritePosRef.current = null;
      return;
    }
    const loaded = partsFromLog(nextLog, null);
    partsRef.current = loaded;
    setParts(loaded);
    overwritePosRef.current = logHasTime(nextLog) ? startField * 2 : null;
  }

  function move(deltaAthlete: number, deltaRep: number) {
    if (!cell || !block || present.length === 0) return;
    const athleteIndex = present.findIndex((athlete) => athlete.id === cell.athleteId);
    const nextAthlete = present[Math.min(present.length - 1, Math.max(0, athleteIndex + deltaAthlete))];
    const split = splitRepNumber(cell.repNumber, innerCount(block));
    const nextInner = Math.min(innerCount(block), Math.max(1, split.innerRep + deltaRep));
    applyCell(
      {
        athleteId: nextAthlete.id,
        blockId: block.id,
        repNumber: flatRepNumber(round, nextInner, innerCount(block)),
      },
      true,
    );
  }

  function activeRepDistance(): number | undefined {
    const activeCell = cellRef.current;
    if (!activeCell || !block) return undefined;
    return flattenInner(block)[splitRepNumber(activeCell.repNumber, innerCount(block)).innerRep - 1]?.distanceM;
  }

  function onDigit(digit: string) {
    const activeCell = cellRef.current;
    const activeWorkoutId = workoutIdRef.current;
    if (!activeCell || !activeWorkoutId) return;
    const distanceM = activeRepDistance();
    setInvalid(false);
    if (overwritePosRef.current !== null) {
      const pos = overwritePosRef.current;
      const fieldIdx = Math.floor(pos / 2) as Field;
      const charIdx = pos % 2;
      const key = FIELDS[fieldIdx];
      const next = { ...partsRef.current };
      const padded = (next[key] || "").padEnd(2, " ");
      const chars = padded.split("");
      chars[charIdx] = digit;
      next[key] = chars.join("").trimEnd();
      const nextPos = pos + 1;
      overwritePosRef.current = nextPos >= 6 ? null : nextPos;
      const nextFieldIdx = (overwritePosRef.current !== null ? Math.floor(overwritePosRef.current / 2) : fieldIdx) as Field;
      fieldRef.current = nextFieldIdx;
      setParts(next);
      setField(nextFieldIdx);
      partsRef.current = next;
      if (isTimeComplete(next, distanceM)) {
        queueSave(activeWorkoutId, activeCell, next, splitAtRef.current, strokeRef.current);
      } else {
        void actions.scheduleTimeSave(activeWorkoutId, activeCell, next, splitAtRef.current, strokeRef.current, { distanceM });
      }
      return;
    }
    const next = { ...partsRef.current };
    let nextField = fieldRef.current;
    let placed = false;
    for (let index = fieldRef.current; index < 3; index += 1) {
      const key = FIELDS[index];
      if (next[key].length >= 2) continue;
      if (key === "ss" && !canAcceptSecondsDigit(next[key], digit)) {
        setInvalid(true);
        haptic(30);
        fieldRef.current = 1;
        setField(1);
        return;
      }
      next[key] += digit;
      nextField = (next[key].length === 2 && index < 2 ? index + 1 : index) as Field;
      placed = true;
      break;
    }
    if (!placed) {
      overwritePosRef.current = fieldRef.current * 2;
      onDigit(digit);
      return;
    }
    setParts(next);
    fieldRef.current = nextField;
    setField(nextField);
    partsRef.current = next;
    if (isTimeComplete(next, distanceM)) {
      queueSave(activeWorkoutId, activeCell, next, splitAtRef.current, strokeRef.current);
    } else {
      void actions.scheduleTimeSave(activeWorkoutId, activeCell, next, splitAtRef.current, strokeRef.current, { distanceM });
    }
  }

  function onBackspace() {
    overwritePosRef.current = null;
    setInvalid(false);
    const next = { ...partsRef.current };
    let nextField = fieldRef.current;
    for (let index = fieldRef.current; index >= 0; index -= 1) {
      const key = FIELDS[index];
      if (next[key].length) {
        next[key] = next[key].slice(0, -1);
        nextField = index as Field;
        break;
      }
    }
    setParts(next);
    fieldRef.current = nextField;
    setField(nextField);
    partsRef.current = next;
  }

  function commitActive() {
    const key = FIELDS[fieldRef.current];
    // Hundredths stay as typed: padding "4" to "40" would turn tenths into hundredths.
    if (key === "cc") return partsRef.current;
    const padded = padClockDigit(key, partsRef.current[key]);
    if (padded === partsRef.current[key]) return partsRef.current;
    const next = { ...partsRef.current, [key]: padded };
    setParts(next);
    partsRef.current = next;
    return next;
  }

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true]")) return;
      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        onDigit(event.key);
        return;
      }
      if (event.key === "Backspace") {
        event.preventDefault();
        onBackspace();
        return;
      }
      if (event.key === "Enter") {
        if (target?.closest("button, a")) return;
        event.preventDefault();
        const nextParts = commitActive();
        if (field < 2) setField((current) => (current + 1) as Field);
        else {
          if (workout && cell && isTimeConfirmed(nextParts, activeRepDistance())) {
            queueSave(workout.id, cell, nextParts, splitAt, stroke, true);
          }
          move(1, 0);
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (!workout && !historyLoaded) {
    // An older workout arrives with the history, a moment after the recent weeks.
    return <div className="px-4 py-16 text-center text-mute" role="status"><HistoryStatus empty="" /></div>;
  }

  if (!workout) {
    return (
      <div className="px-4 py-16 text-center text-mute">
        {t("Treino não encontrado.")}
        <Link href="/coach" className="mt-4 block text-aqua">
          Voltar
        </Link>
      </div>
    );
  }

  if (!block) {
    return (
      <div className="px-4 py-16 text-center text-mute">
        {t("Este treino ainda não tem blocos.")}
        <Link href={`/coach/workouts/${workout.id}/edit`} className="mt-4 block text-aqua">
          {t("Editar treino")}
        </Link>
      </div>
    );
  }

  const athlete = present.find((item) => item.id === cell?.athleteId);
  const selectedSplit = cell && innerReps ? splitRepNumber(cell.repNumber, innerReps) : null;
  const selectedInner = selectedSplit ? inners[selectedSplit.innerRep - 1] : undefined;
  const availableSplits = selectedInner ? splitChoices(selectedInner.distanceM) : [];
  const activeSplitMarks = availableSplits.filter((choice) =>
    (selectedInner?.splitMarks ?? []).some((mark) => sameMeters(mark, choice.atM)),
  );

  return (
    <main id="conteudo" className="flex h-dvh flex-col overflow-hidden bg-ink no-select">
      <header className="safe-top flex items-center gap-3 px-3 pb-2 pt-1">
        <button
          type="button"
          onClick={() => {
            router.push(`/coach?date=${workout.date}`);
            void flushTimes();
          }}
          className="rounded-xl border border-line bg-panel p-2 text-mist"
          aria-label={t("Voltar")}
        >
          <IconBack />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-medium">{displayTitle(workout.title)}</h1>
          <p className="text-xs text-mute">
            {workout.course === "scm" || workout.course === "lcm" ? `${COURSE_LABEL[workout.course]} · ` : ""}
            {t("{count} na água", { count: present.length })} ·{" "}
            {t("{done}/{total} tempos", { done: filled, total: present.length * requiredReps || 0 })}
          </p>
        </div>
        {saved ? <span className="text-xs font-semibold text-aqua">{saved}</span> : null}
        <button
          type="button"
          onClick={() => void flushTimes()}
          disabled={saving}
          className="h-9 rounded-xl bg-aqua hover:bg-aqua-2 px-3 text-xs font-semibold text-white disabled:opacity-60"
        >
          {saving ? t("A guardar…") : t("Guardar")}
        </button>
        <OfflinePill />
      </header>

      {dayWorkouts.length > 1 && (
        <div className="flex gap-2 overflow-x-auto px-3 pb-2">
          {dayWorkouts.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                persistCurrent();
                setWorkoutId(item.id);
                setBlockId("");
                setRound(1);
                setCell(null);
                setSplitAt(null);
                bootstrapped.current = false;
              }}
              className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${
                item.id === workout.id ? "bg-aqua text-ink" : "border border-line bg-panel text-mute"
              }`}
            >
              {/* Parallel group sessions share shift and title: the volume tells them apart, as on the calendar. */}
              {SHIFT_LABEL[item.shift]} · {displayTitle(item.title)} · {formatMeters(workoutMeters(item))}
            </button>
          ))}
        </div>
      )}

      <div className="flex gap-2 overflow-x-auto px-3 pb-2">
        {workout.blocks.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              persistCurrent();
              setBlockId(item.id);
              setRound(1);
              setCell(null);
              setSplitAt(null);
              bootstrapped.current = false;
            }}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${
              item.id === block.id ? "bg-aqua text-ink" : "border border-line bg-panel text-mute"
            }`}
          >
            {BLOCK_LABEL[item.type]} · {formatSet(item)}
          </button>
        ))}
      </div>

      {rounds > 1 && (
        <div className="flex gap-2 overflow-x-auto px-3 pb-2">
          {Array.from({ length: rounds }, (_, index) => (
            <button
              key={index}
              type="button"
              onClick={() => setRound(index + 1)}
              className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${
                round === index + 1 ? "bg-aqua text-white" : "border border-line text-mute"
              }`}
            >
              {t("Série {n}", { n: index + 1 })}
            </button>
          ))}
        </div>
      )}

      {block.betweenRounds && rounds > 1 && (
        <p className="px-3 pb-2 text-xs text-mute">
          {block.betweenRounds.afterEach
            ? t("Suave no fim de cada série: {distance}m", { distance: formatDistance(block.betweenRounds.distanceM) })
            : t("Suave entre séries: {distance}m", { distance: formatDistance(block.betweenRounds.distanceM) })}
        </p>
      )}

      {!timesAllowed && (
        <p className="px-3 pb-2 text-xs text-mute">{t("Aquecimento e soltar não têm tempos registados.")}</p>
      )}

      <div className="matrix-scroll min-h-0 flex-1 overflow-auto px-2 pb-2">
        <div
          className="grid min-w-max"
          style={{ gridTemplateColumns: `122px repeat(${innerReps}, minmax(84px, 1fr))` }}
        >
          <button
            type="button"
            onClick={() => setPicker(true)}
            className="sticky left-0 z-10 bg-ink px-2 py-2 text-left text-xs font-semibold tracking-[0.12em] text-aqua"
          >
            {t("Editar atletas")}
          </button>
          {inners.map((item) => (
            <div key={item.index} className="px-1 py-1 text-center">
              <p className="font-mono text-xs text-mute">
                {item.index + 1}
                <span> · {formatDistance(item.distanceM)}m</span>
              </p>
              {item.parts?.length ? (
                <p className="text-[9px] font-semibold leading-tight text-sand">{formatParts(item.parts)}</p>
              ) : (
                <p className="text-xs font-semibold text-sand">{INTENSITY_LABEL[item.intensity]}</p>
              )}
              {!timesAllowed || !needsClockTime(item.intensity, block.type) ? <p className="text-[9px] text-mute">{t("sem tempo")}</p> : null}
              <p className="font-mono text-xs text-aqua">
                {block.noSendOff ? "—" : formatSendOff(item.sendOffSeconds)}
              </p>
              {item.fromBlock && (
                <p className="mt-0.5 text-xs font-semibold text-sand">{t("bloco")}</p>
              )}
              {item.stroke && (
                <p className="mt-0.5 text-[9px] font-semibold leading-tight text-aqua">{WORKOUT_STROKE_LABEL[item.stroke]}</p>
              )}
              {item.gear.length > 0 && (
                <p className="mt-0.5 text-[9px] leading-tight text-mute">{formatGear(item.gear)}</p>
              )}
            </div>
          ))}

          {innerReps === 0 && (
            <div className="sticky left-0 z-10 border-t border-line bg-ink-2 px-2 py-4 text-sm text-mute">
              {t("Esta série ainda não tem reps.")}
            </div>
          )}

          {present.map((row) => (
            <Row
              key={row.id}
              name={row.name}
              reps={innerReps}
              selectedInner={
                selectedSplit && cell?.athleteId === row.id && selectedSplit.round === round ? selectedSplit.innerRep : 0
              }
              getLog={(innerRep) => logsByCell.get(cellKey(row.id, flatRepNumber(round, innerRep, innerReps)))}
              hr={sessionFor(hrSessions, workout.id, row.id)}
              onSelect={
                timesAllowed
                  ? (innerRep) => applyCell({ athleteId: row.id, blockId: block.id, repNumber: flatRepNumber(round, innerRep, innerReps) }, true)
                  : undefined
              }
              onRemove={() => removeAthleteFromMatrix(row.id)}
            />
          ))}

          {innerReps > 0 && (
            <>
              <button
                type="button"
                onClick={() => setPicker(true)}
                className="sticky left-0 z-10 flex items-center gap-2 border-t border-line bg-ink-2 px-2 py-2 text-left text-aqua"
              >
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-aqua/15">
                  <IconPlus className="h-4 w-4" />
                </span>
                <span className="text-[13px] font-semibold">{t("Adicionar atleta")}</span>
              </button>
              {inners.map((item) => (
                <div key={`add-${item.index}`} className="border-t border-l border-line bg-panel/20" />
              ))}
            </>
          )}
        </div>
      </div>

      {cell && athlete && selectedSplit && selectedInner && (
        <SwimKeyboard
          parts={parts}
          field={field}
          invalid={invalid}
          athleteName={athlete.name}
          repLabel={`${rounds > 1 ? `S${selectedSplit.round} · ` : ""}R${selectedSplit.innerRep} · ${formatDistance(selectedInner.distanceM)}m${block.segments[selectedInner.segmentIndex]?.bands?.length ? ` · ${formatSendOff(sendOffFor(block.segments[selectedInner.segmentIndex], selectedInner.sendOffSeconds, athlete.groupName))}` : ""}`}
          finalLabel={formatDistance(selectedInner.distanceM) + "m"}
          splitMarks={activeSplitMarks}
          activeSplit={splitAt}
          availableSplits={availableSplits}
          collapsed={!keyboardOpen}
          onToggleCollapse={() => setKeyboardOpen((open) => !open)}
          onDigit={onDigit}
          onBackspace={onBackspace}
          onField={(nextField) => {
            commitActive();
            fieldRef.current = nextField;
            setField(nextField);
            const log = findLog(timeLogs, workout.id, cell);
            overwritePosRef.current = logHasTime(log) ? nextField * 2 : null;
          }}
          onPrevAthlete={() => move(-1, 0)}
          onNextAthlete={() => move(1, 0)}
          onPrevRep={() => move(0, -1)}
          onNextRep={() => move(0, 1)}
          onSplit={(atM) => {
            persistCurrent();
            setSplitAt(atM);
            splitAtRef.current = atM;
            const splitField = clockStartField(atM ?? selectedInner.distanceM);
            fieldRef.current = splitField;
            setField(splitField);
            setInvalid(false);
            const splitParts = partsFromLog(findLog(timeLogs, workout.id, cell), atM);
            partsRef.current = splitParts;
            setParts(splitParts);
          }}
          onToggleSplit={(atM) => {
            const current = selectedInner.splitMarks ?? [];
            const on = current.some((mark) => sameMeters(mark, atM));
            const next = on ? current.filter((mark) => !sameMeters(mark, atM)) : [...current, atM].sort((a, b) => a - b);
            persistCurrent();
            actions.setSplitMarks(workout.id, block.id, selectedInner.segmentIndex, next);
            if (on && splitAt != null && sameMeters(splitAt, atM)) {
              setSplitAt(null);
              setField(clockStartField(selectedInner.distanceM));
              setParts(partsFromLog(findLog(timeLogs, workout.id, cell), null));
            }
          }}
          onClear={() => {
            if (!cell) return;
            const blank = emptyParts();
            partsRef.current = blank;
            setParts(blank);
            overwritePosRef.current = null;
            setInvalid(false);
            const before = findLog(timeLogs, workout.id, cell);
            const split = splitAtRef.current;
            const shown = partsFromLog(before, split);
            queueSave(workout.id, cell, blank, split, strokeRef.current, false, UNDO_MS);
            if (!before || (isEmptyParts(shown) && !before.skipped)) return;
            pushToast({
              tone: "info",
              message: t("Tempo apagado"),
              actionLabel: t("Desfazer"),
              ttlMs: UNDO_MS,
              onAction: () => {
                const now = cellRef.current;
                const sameCell =
                  now?.athleteId === cell.athleteId &&
                  now.blockId === cell.blockId &&
                  now.repNumber === cell.repNumber &&
                  splitAtRef.current === split;
                // Typed again since: the new time wins, Desfazer does nothing.
                if (sameCell && !isEmptyParts(partsRef.current)) return;
                void actions.undoTimeClear(before, split).catch(() => {
                  saveErrors.current += 1;
                });
                if (!sameCell) return;
                partsRef.current = shown;
                setParts(shown);
                overwritePosRef.current = fieldRef.current * 2;
              },
            });
          }}
          onNotDone={() => {
            if (!cell) return;
            const blank = emptyParts();
            partsRef.current = blank;
            setParts(blank);
            overwritePosRef.current = null;
            setInvalid(false);
            void actions.skipTime(workout.id, cell, strokeRef.current).catch(() => {
              saveErrors.current += 1;
            });
          }}
          stroke={stroke}
          onStroke={(next) => {
            setStroke(next);
            strokeRef.current = next;
            if (!cell) return;
            const currentParts = partsRef.current;
            if (!isEmptyParts(currentParts) && !isValidSeconds(currentParts.ss)) return;
            const log = findLog(timeLogs, workout.id, cell);
            if (logHasTime(log) || !isEmptyParts(currentParts)) {
              queueSave(workout.id, cell, currentParts, splitAtRef.current, next);
            }
          }}
        />
      )}

      {picker && <AthletePicker workoutId={workout.id} onClose={() => setPicker(false)} />}
    </main>
  );
}

function findLog(logs: TimeLog[], workoutId: string, cell: CellRef): TimeLog | undefined {
  return logs.find(
    (log) =>
      log.workoutId === workoutId &&
      log.blockId === cell.blockId &&
      log.athleteId === cell.athleteId &&
      log.repNumber === cell.repNumber,
  );
}

function Row({
  name,
  reps,
  selectedInner,
  getLog,
  onSelect,
  onRemove,
  hr,
}: {
  name: string;
  hr?: HrSession;
  reps: number;
  selectedInner: number;
  getLog: (innerRep: number) => TimeLog | undefined;
  /** Undefined when this block isn't timed (warmup/recovery): cells render read-only. */
  onSelect?: (innerRep: number) => void;
  onRemove?: () => void;
}) {
  const t = useT();
  return (
    <>
      <div className="sticky left-0 z-10 flex items-center gap-1.5 border-t border-line bg-ink-2 px-2 py-2">
        {onRemove ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onRemove();
            }}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-coral/15 text-coral"
            aria-label={t("Tirar {name} deste treino", { name })}
          >
            <IconMinus className="h-4 w-4" />
          </button>
        ) : null}
        <p className="min-w-0 flex-1 truncate text-[13px] font-semibold leading-tight">{name}</p>
        {hr?.maxHr ? (
          <span className="shrink-0 font-mono text-xs text-coral" title={t("Frequência cardíaca máxima do treino")}>
            ♥{hr.maxHr}
          </span>
        ) : null}
      </div>
      {Array.from({ length: reps }, (_, index) => {
        const innerRep = index + 1;
        const log = getLog(innerRep);
        const selected = selectedInner === innerRep;
        const splits = (log?.splits ?? []).filter((item) => hasClockTime(item.mm, item.ss, item.cc)).length;
        const hasFinal = Boolean(log && hasClockTime(log.mm, log.ss, log.cc));
        if (!onSelect) {
          return (
            <div key={innerRep} className="border-t border-l border-line bg-panel/20 px-1 py-2 text-center font-mono text-[12px] leading-none text-mute/40">
              —
            </div>
          );
        }
        return (
          <button
            key={innerRep}
            type="button"
            onPointerDown={(event) => {
              event.preventDefault();
              onSelect(innerRep);
            }}
            className={`border-t border-l border-line px-1 py-2 font-mono text-[12px] leading-none ${
              selected ? "bg-aqua/15 ring-1 ring-inset ring-aqua" : "bg-panel/50"
            }`}
          >
            {hasFinal ? (
              <span className={log?.pending ? "text-sand" : "text-mist"}>{formatTimeAsWritten(log!)}</span>
            ) : splits ? (
              <span className="text-sand">{t("{count} parc.", { count: splits })}</span>
            ) : (
              <span className="text-mute/50">—</span>
            )}
            {/* On the selection colour the muted grey falls below 4.5:1 (WCAG 1.4.3); the deep blue keeps ~7.8:1. */}
            {logHasTime(log) && (
              <span className={`mt-0.5 block text-[9px] ${selected ? "text-aqua-2" : "text-mute"}`}>{strokeLabel(log?.stroke) || "—"}</span>
            )}
            {hasFinal && splits > 0 && (
              <span className={`mt-0.5 block text-[9px] ${selected ? "text-aqua-2" : "text-mute"}`}>+{splits}</span>
            )}
          </button>
        );
      })}
    </>
  );
}

function firstEmptyCell(
  athleteIds: string[],
  block: WorkoutBlock,
  logs: TimeLog[],
  workoutId: string,
): CellRef {
  const inners = flattenInner(block);
  const total = totalReps(block);
  for (const athleteId of athleteIds) {
    for (let rep = 1; rep <= total; rep += 1) {
      const split = splitRepNumber(rep, inners.length || 1);
      const inner = inners[split.innerRep - 1];
      if (inner && !needsClockTime(inner.intensity, block.type)) continue;
      const existing = logs.find(
        (log) =>
          log.workoutId === workoutId &&
          log.blockId === block.id &&
          log.athleteId === athleteId &&
          log.repNumber === rep,
      );
      if (!logHasTime(existing)) return { athleteId, blockId: block.id, repNumber: rep };
    }
  }
  return { athleteId: athleteIds[0], blockId: block.id, repNumber: 1 };
}

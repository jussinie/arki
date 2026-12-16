import { useState, type FormEvent } from 'react';
import {
  WEIGHT_RANGE_MESSAGE,
  computeWeightTrend,
  filterTrendByWindow,
  formatWeightInputKg,
  formatWeightKg,
  parseWeightKgInput,
  weightEntryOnLocalDate,
} from '../model';
import { useDeleteWeight, useSaveWeight, useWeightEntries } from '../api';
import { WeightHistoryList } from './WeightHistoryList';
import { WeightTrendChart, type WeightTimeframe } from './WeightTrendChart';
import './WeightTracker.css';

const SAVE_WEIGHT_ERROR = 'Could not save weight. Try again.';
const REMOVE_WEIGHT_ERROR = 'Could not remove weight. Try again.';

type WeightTrackerProps = {
  localDate: string;
  today: string;
  onSelectDate: (localDate: string) => void;
};

type WeightFormProps = {
  savedInput: string;
  hasEntry: boolean;
  saveError: boolean;
  removeError: boolean;
  busy: boolean;
  onSave: (weightGrams: number) => void;
  onRemove: () => void;
};

function WeightForm({
  savedInput,
  hasEntry,
  saveError,
  removeError,
  busy,
  onSave,
  onRemove,
}: WeightFormProps) {
  const [draft, setDraft] = useState(savedInput);
  const [inputError, setInputError] = useState<string | null>(null);
  const message =
    inputError ??
    (saveError ? SAVE_WEIGHT_ERROR : null) ??
    (removeError ? REMOVE_WEIGHT_ERROR : null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    try {
      const nextWeightGrams = parseWeightKgInput(draft);
      setDraft(formatWeightInputKg(nextWeightGrams));
      setInputError(null);
      onSave(nextWeightGrams);
    } catch (error) {
      setInputError(
        error instanceof Error ? error.message : WEIGHT_RANGE_MESSAGE
      );
    }
  }

  return (
    <form className="weight-tracker__form" onSubmit={handleSubmit}>
      <div className="weight-tracker__field">
        <label htmlFor="weight-kg">Weight (kg)</label>
        <input
          id="weight-kg"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          value={draft}
          aria-invalid={inputError !== null}
          {...(message ? { 'aria-describedby': 'weight-error' } : {})}
          onChange={(event) => {
            setDraft(event.target.value);
          }}
        />
      </div>
      <button className="weight-tracker__save" type="submit" disabled={busy}>
        {hasEntry ? 'Update weight' : 'Save weight'}
      </button>
      {hasEntry ? (
        <button
          className="weight-tracker__remove"
          type="button"
          disabled={busy}
          onClick={onRemove}
        >
          Remove weight
        </button>
      ) : null}
      {message ? (
        <p className="weight-tracker__error" id="weight-error" role="alert">
          {message}
        </p>
      ) : null}
    </form>
  );
}

/**
 * Daily weigh-in card (ARK-52, ARK-53): one stored weight per local calendar
 * day, updated in place or removed without a page reload.
 */
export function WeightTracker({
  localDate,
  today,
  onSelectDate,
}: WeightTrackerProps) {
  const entries = useWeightEntries();
  const saveWeight = useSaveWeight();
  const deleteWeight = useDeleteWeight();
  const [timeframe, setTimeframe] = useState<WeightTimeframe>(30);

  const savedEntry =
    entries.data === undefined
      ? undefined
      : weightEntryOnLocalDate(entries.data, localDate);
  const savedInput =
    savedEntry === undefined ? '' : formatWeightInputKg(savedEntry.weightGrams);
  const trendPoints =
    entries.data === undefined ? [] : computeWeightTrend(entries.data);
  const visiblePoints = filterTrendByWindow(
    trendPoints,
    today,
    timeframe === 'all' ? 'all' : timeframe
  );

  if (entries.isPending) {
    return (
      <section className="weight-tracker" aria-labelledby="weight-heading">
        <h3 id="weight-heading" className="weight-tracker__heading">
          Daily weigh-in
        </h3>
        <p role="status">Loading weight…</p>
      </section>
    );
  }

  if (entries.isError || entries.data === undefined) {
    return (
      <section className="weight-tracker" aria-labelledby="weight-heading">
        <h3 id="weight-heading" className="weight-tracker__heading">
          Daily weigh-in
        </h3>
        <p className="weight-tracker__error" role="alert">
          Unable to load weight. Please reload.
        </p>
      </section>
    );
  }

  return (
    <>
      <section className="weight-tracker" aria-labelledby="weight-heading">
        <h3 id="weight-heading" className="weight-tracker__heading">
          Daily weigh-in
        </h3>
        <p className="weight-tracker__value">
          {savedEntry
            ? `${formatWeightKg(savedEntry.weightGrams)} kg`
            : 'No weight logged for this day'}
        </p>
        <WeightForm
          key={`${localDate}:${savedInput}`}
          savedInput={savedInput}
          hasEntry={savedEntry !== undefined}
          saveError={saveWeight.isError}
          removeError={deleteWeight.isError}
          busy={saveWeight.isPending || deleteWeight.isPending}
          onSave={(weightGrams) => {
            saveWeight.mutate({
              localDate,
              weightGrams,
            });
          }}
          onRemove={() => {
            deleteWeight.mutate(localDate);
          }}
        />
      </section>
      <WeightTrendChart
        points={visiblePoints}
        allEntryCount={trendPoints.length}
        timeframe={timeframe}
        onTimeframeChange={setTimeframe}
      />
      <WeightHistoryList
        points={visiblePoints}
        selectedDate={localDate}
        onSelectDate={onSelectDate}
      />
    </>
  );
}

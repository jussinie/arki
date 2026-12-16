import { useState, type FormEvent } from 'react';
import {
  WEIGHT_RANGE_MESSAGE,
  formatWeightInputKg,
  formatWeightKg,
  parseWeightKgInput,
  weightEntryOnLocalDate,
} from '../model';
import { useSaveWeight, useWeightEntries } from '../api';
import './WeightTracker.css';

const SAVE_WEIGHT_ERROR = 'Could not save weight. Try again.';

type WeightTrackerProps = {
  localDate: string;
};

type WeightFormProps = {
  savedInput: string;
  hasEntry: boolean;
  saveError: boolean;
  saving: boolean;
  onSave: (weightGrams: number) => void;
};

function WeightForm({
  savedInput,
  hasEntry,
  saveError,
  saving,
  onSave,
}: WeightFormProps) {
  const [draft, setDraft] = useState(savedInput);
  const [inputError, setInputError] = useState<string | null>(null);
  const message = inputError ?? (saveError ? SAVE_WEIGHT_ERROR : null);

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
      <button className="weight-tracker__save" type="submit" disabled={saving}>
        {hasEntry ? 'Update weight' : 'Save weight'}
      </button>
      {message ? (
        <p className="weight-tracker__error" id="weight-error" role="alert">
          {message}
        </p>
      ) : null}
    </form>
  );
}

/**
 * Daily weigh-in card (ARK-52): one stored weight per local calendar day,
 * updated in place when the same date is logged again.
 */
export function WeightTracker({ localDate }: WeightTrackerProps) {
  const entries = useWeightEntries();
  const saveWeight = useSaveWeight();

  const savedEntry =
    entries.data === undefined
      ? undefined
      : weightEntryOnLocalDate(entries.data, localDate);
  const savedInput =
    savedEntry === undefined ? '' : formatWeightInputKg(savedEntry.weightGrams);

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
        saving={saveWeight.isPending}
        onSave={(weightGrams) => {
          saveWeight.mutate({
            localDate,
            weightGrams,
          });
        }}
      />
    </section>
  );
}

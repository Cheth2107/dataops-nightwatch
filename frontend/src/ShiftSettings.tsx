import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';

interface Settings {
  intervalMinutes: number;
  durationHours: number;
  retryLimit: number;
  scenarios: string[];
}

export function ShiftSettingsForm() {
  const [settings, setSettings] = useState<Settings>();
  const [scenarios, setScenarios] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/settings', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Settings unavailable');
        const data = (await response.json()) as {
          settings: Settings;
          scenarios: string[];
        };
        if (!controller.signal.aborted) {
          setSettings(data.settings);
          setScenarios(data.scenarios);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setNotice('Shift settings could not be loaded.');
      });
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setNotice('');
    try {
      const response = await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      if (!response.ok) throw new Error('Save failed');
      setSettings((await response.json()) as Settings);
      setNotice('Saved for the next shift.');
    } catch {
      setNotice('Shift settings could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-heading">
        <h2>Next shift</h2>
      </div>
      {settings && (
        <form className="details" onSubmit={(event) => void save(event)}>
          <div className="filters">
            {(
              [
                ['intervalMinutes', 'Schedule interval (minutes)', 5, 15],
                ['durationHours', 'Live shift duration (hours)', 6, 24],
                ['retryLimit', 'Transient retries', 0, 4],
              ] as const
            ).map(([key, label, min, max]) => (
              <label key={key}>
                {label}
                <input
                  type="number"
                  value={Number.isNaN(settings[key]) ? '' : settings[key]}
                  min={min}
                  max={max}
                  required
                  onChange={(event) =>
                    setSettings({
                      ...settings,
                      [key]: event.target.valueAsNumber,
                    })
                  }
                />
              </label>
            ))}
          </div>
          <fieldset className="scenario-settings">
            <legend>Synthetic scenarios</legend>
            {scenarios.map((scenario) => (
              <label key={scenario}>
                <input
                  type="checkbox"
                  checked={settings.scenarios.includes(scenario)}
                  onChange={(event) => {
                    const selected = event.target.checked
                      ? [...settings.scenarios, scenario]
                      : settings.scenarios.filter(
                          (value) => value !== scenario,
                        );
                    setSettings({
                      ...settings,
                      scenarios: scenarios.filter((value) =>
                        selected.includes(value),
                      ),
                    });
                  }}
                />
                {scenario.replaceAll('-', ' ')}
              </label>
            ))}
          </fieldset>
          <div>
            <button
              type="submit"
              className="control"
              disabled={saving || !settings.scenarios.length}
            >
              {saving ? 'Saving' : 'Save settings'}
            </button>
          </div>
        </form>
      )}
      {notice && (
        <p className="details" role="status">
          {notice}
        </p>
      )}
    </section>
  );
}

import { useEffect, useState } from "react";
import { FlaskConical, Pencil, Plus, ShieldCheck, ShieldAlert, Trash2, Power } from "lucide-react";
import { apiRequest } from "../api";
import GremlinMascot from "./GremlinMascot";

const PERSONALITY_PRESETS = [
  "analytical",
  "cautious",
  "bold",
  "strict",
  "optimistic",
  "creative",
  "pragmatic",
];

const CRITERIA_PRESETS = [
  "cost",
  "speed",
  "feasibility",
  "risk",
  "effort",
  "learning_depth",
  "reach",
];

const EMPTY_FORM = {
  id: null,
  name: "",
  role: "",
  description: "",
  personality_traits: ["analytical", "pragmatic"],
  focus_criteria: ["feasibility"],
  extra_instructions: "",
  is_active: true,
  is_locked_role: false,
};

export default function GremlinMaker({ gremlins, onLibraryRefresh, onTracesUpdated }) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [traitInput, setTraitInput] = useState("");
  const [criterionInput, setCriterionInput] = useState("");

  const [validation, setValidation] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const [testGoal, setTestGoal] = useState(
    "I want to learn Python, build a portfolio, and become internship-ready within three months."
  );
  const [testingId, setTestingId] = useState(null);
  const [testResult, setTestResult] = useState(null);

  useEffect(() => {
    if (!form.name.trim() && !form.role.trim()) {
      setValidation(null);
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const { data } = await apiRequest("/api/gremlins/validate", {
          method: "POST",
          body: JSON.stringify({
            name: form.name,
            role: form.role,
            description: form.description,
            personality_traits: form.personality_traits,
            focus_criteria: form.focus_criteria,
            extra_instructions: form.extra_instructions,
            is_active: form.is_active,
          }),
        });
        setValidation(data);
      } catch {
        // ignore transient preview validation errors
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [
    form.name,
    form.role,
    form.description,
    form.personality_traits,
    form.focus_criteria,
    form.extra_instructions,
    form.is_active,
  ]);

  const toggleTag = (field, value) => {
    const clean = value.trim().toLowerCase();
    if (!clean) return;
    setForm((prev) => {
      const list = prev[field] || [];
      if (list.includes(clean)) {
        return { ...prev, [field]: list.filter((x) => x !== clean) };
      }
      if (list.length >= 6) return prev;
      return { ...prev, [field]: [...list, clean] };
    });
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const payload = {
        name: form.name,
        role: form.role,
        description: form.description,
        personality_traits: form.personality_traits,
        focus_criteria: form.focus_criteria,
        extra_instructions: form.extra_instructions,
        is_active: form.is_active,
      };
      if (form.id) {
        await apiRequest(`/api/gremlins/${form.id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest("/api/gremlins", {
          method: "POST",
          body: JSON.stringify(payload),
        });
      }
      setForm(EMPTY_FORM);
      onLibraryRefresh?.();
      onTracesUpdated?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (g) => {
    try {
      await apiRequest(`/api/gremlins/${g.id}`, {
        method: "PATCH",
        body: JSON.stringify({ is_active: !g.is_active }),
      });
      onLibraryRefresh?.();
      onTracesUpdated?.();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleDelete = async (g) => {
    try {
      await apiRequest(`/api/gremlins/${g.id}`, { method: "DELETE" });
      if (form.id === g.id) setForm(EMPTY_FORM);
      onLibraryRefresh?.();
    } catch (err) {
      setError(err.message);
    }
  };

  const handleTestGremlin = async (g) => {
    setTestingId(g.id);
    setError(null);
    try {
      const { data } = await apiRequest(`/api/gremlins/${g.id}/test`, {
        method: "POST",
        body: JSON.stringify({ sample_goal: testGoal }),
      });
      setTestResult(data.result);
      onTracesUpdated?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setTestingId(null);
    }
  };

  const defaultGremlins = (gremlins || []).filter((g) => g.source === "default");
  const userGremlins = (gremlins || []).filter((g) => g.source !== "default");

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Gremlin Forge Studio */}
      <section data-gremlin-guide="maker-form" className="g-card p-5 lg:col-span-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-bold">
              {form.id ? `Edit ${form.name}` : "Gremlin Forge"}
            </h2>
            <p className="text-xs text-[var(--g-text-muted)]">
              Craft reusable specialist Gremlins with live guardrail validation.
            </p>
          </div>
          {form.id && (
            <button
              type="button"
              onClick={() => setForm(EMPTY_FORM)}
              className="g-btn-secondary px-2.5 py-1 text-xs font-semibold"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <div data-gremlin-guide="maker-preview" className="g-panel-recessed mb-4 flex items-center gap-4 p-3.5">
          <GremlinMascot
            gremlin={{
              ...form,
              name: form.name || "Custom Gremlin",
              slug: form.slug || form.name || "custom",
              source: form.source || "user",
            }}
            state={saving ? "working" : form.is_active ? "entering" : "disabled"}
            size={84}
          />
          <div className="min-w-0 flex-1">
            <div className="font-display truncate text-sm font-bold">
              {form.name.trim() || "New Custom Gremlin"}
            </div>
            <p className="mt-0.5 line-clamp-2 text-[11px] text-[var(--g-text-muted)]">
              {form.role.trim() || "Define its analytical role, traits, and focus criteria below."}
            </p>
            <div className="mt-2 flex flex-wrap gap-1">
              {form.focus_criteria.slice(0, 3).map((c) => (
                <span
                  key={c}
                  className="g-badge-accent rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
                >
                  {c}
                </span>
              ))}
            </div>
          </div>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-bold">Name</label>
            <input
              type="text"
              value={form.name}
              disabled={form.is_locked_role}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder='e.g. "Study Gremlin" or "Marketing Gremlin"'
              className="g-input w-full px-3 py-2 text-sm disabled:opacity-60"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold">
              Analytical Role {form.is_locked_role && "(Locked for Core Gremlin)"}
            </label>
            <textarea
              rows={2}
              value={form.role}
              disabled={form.is_locked_role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
              placeholder="What specific part of the goal does this Gremlin analyze?"
              className="g-input w-full px-3 py-2 text-xs disabled:opacity-60"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold">
              Personality Traits (style only, max 6)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {PERSONALITY_PRESETS.map((trait) => {
                const active = form.personality_traits.includes(trait);
                return (
                  <button
                    key={trait}
                    type="button"
                    onClick={() => toggleTag("personality_traits", trait)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                      active
                        ? "border-[var(--g-accent)] bg-[var(--g-accent)] text-[var(--g-accent-fg)]"
                        : "border-[var(--g-border)] bg-[var(--g-surface-2)] text-[var(--g-text-secondary)] hover:border-[var(--g-accent)]"
                    }`}
                  >
                    {trait}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                value={traitInput}
                onChange={(e) => setTraitInput(e.target.value)}
                placeholder="Custom trait..."
                className="g-input flex-1 px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => {
                  toggleTag("personality_traits", traitInput);
                  setTraitInput("");
                }}
                className="g-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold">
              Focus Criteria (what it judges plans on, max 6)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {CRITERIA_PRESETS.map((crit) => {
                const active = form.focus_criteria.includes(crit);
                return (
                  <button
                    key={crit}
                    type="button"
                    onClick={() => toggleTag("focus_criteria", crit)}
                    className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
                      active
                        ? "g-badge-accent"
                        : "border-[var(--g-border)] bg-[var(--g-surface-2)] text-[var(--g-text-secondary)] hover:border-[var(--g-accent)]"
                    }`}
                  >
                    {crit}
                  </button>
                );
              })}
            </div>
            <div className="mt-2 flex gap-2">
              <input
                type="text"
                value={criterionInput}
                onChange={(e) => setCriterionInput(e.target.value)}
                placeholder="Custom criterion..."
                className="g-input flex-1 px-2.5 py-1.5 text-xs"
              />
              <button
                type="button"
                onClick={() => {
                  toggleTag("focus_criteria", criterionInput);
                  setCriterionInput("");
                }}
                className="g-btn-secondary inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold">Extra Instructions</label>
            <textarea
              rows={2}
              value={form.extra_instructions}
              onChange={(e) => setForm({ ...form, extra_instructions: e.target.value })}
              placeholder="Special rules this Gremlin should follow..."
              className="g-input w-full px-3 py-2 text-xs"
            />
          </div>

          {validation && (
            <div className={`rounded-xl p-3 text-xs ${validation.allowed ? "g-badge-ok" : "g-badge-err"}`}>
              <div className="flex items-center gap-1.5 font-bold">
                {validation.allowed ? (
                  <ShieldCheck className="h-4 w-4" />
                ) : (
                  <ShieldAlert className="h-4 w-4" />
                )}
                Guardrail Middleware: {validation.allowed ? "Passed" : "Blocked"}
              </div>
              {validation.errors?.map((err, i) => (
                <div key={i} className="mt-1">&bull; {err}</div>
              ))}
              {validation.warnings?.map((warn, i) => (
                <div key={i} className="mt-1 opacity-90">&#9888; {warn}</div>
              ))}
            </div>
          )}

          {error && (
            <div className="g-badge-err rounded-xl p-3 text-xs">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={saving || (validation && !validation.allowed)}
            className="g-btn-cta w-full px-4 py-2.5 text-xs font-bold disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? "Saving..." : form.id ? "Update Gremlin" : "Save Gremlin to Forge"}
          </button>
        </form>
      </section>

      {/* Right: Library & Sandbox Tester */}
      <section className="space-y-6 lg:col-span-7">
        <div data-gremlin-guide="maker-library" className="g-card p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold">
              Custom Forged Gremlins ({userGremlins.length})
            </h2>
            <span className="text-xs text-[var(--g-text-muted)]">Reusable across any mission</span>
          </div>

          {userGremlins.length === 0 ? (
            <div className="g-panel-recessed border-dashed p-6 text-center text-xs text-[var(--g-text-muted)]">
              No custom Gremlins forged yet. Craft one on the left!
            </div>
          ) : (
            <div className="space-y-2.5">
              {userGremlins.map((g) => (
                <GremlinLibraryCard
                  key={g.id}
                  gremlin={g}
                  testingId={testingId}
                  onEdit={() => setForm(g)}
                  onToggle={() => handleToggleActive(g)}
                  onDelete={() => handleDelete(g)}
                  onTest={() => handleTestGremlin(g)}
                />
              ))}
            </div>
          )}
        </div>

        <div className="g-card p-5">
          <h2 className="font-display mb-3 text-lg font-bold">
            Core Specialist Roster ({defaultGremlins.length})
          </h2>
          <div className="space-y-2.5">
            {defaultGremlins.map((g) => (
              <GremlinLibraryCard
                key={g.id}
                gremlin={g}
                testingId={testingId}
                onEdit={() => setForm(g)}
                onToggle={() => handleToggleActive(g)}
                onTest={() => handleTestGremlin(g)}
              />
            ))}
          </div>
        </div>

        <div data-gremlin-guide="maker-sandbox" className="g-card p-5">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-[var(--g-accent)]" />
            <h3 className="font-display text-sm font-bold">
              Sandbox Test Goal (used by &ldquo;Test&rdquo; buttons above)
            </h3>
          </div>
          <input
            type="text"
            value={testGoal}
            onChange={(e) => setTestGoal(e.target.value)}
            className="g-input mt-2.5 w-full px-3 py-2 text-xs"
          />

          {testResult && (
            <div className="g-panel-recessed speech-pop mt-4 p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <GremlinMascot slug={testResult.slug} gremlin={testResult} state="happy" size={56} />
                  <span className="font-display font-bold">
                    {testResult.name} Test Result
                  </span>
                </div>
                <span className="font-mono text-[var(--g-text-muted)]">
                  {testResult.latency_ms} ms &bull; {testResult.usage?.total_tokens ?? "?"} tokens
                </span>
              </div>
              <p className="mt-2 text-[var(--g-text)]">{testResult.analysis?.summary}</p>
              <ul className="mt-2 list-disc pl-4 text-[var(--g-text-secondary)]">
                {(testResult.analysis?.key_findings || []).map((f, i) => (
                  <li key={i}>{f}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

function GremlinLibraryCard({
  gremlin,
  testingId,
  onEdit,
  onToggle,
  onDelete,
  onTest,
}) {
  const isTesting = testingId === gremlin.id;
  const mascotState = isTesting ? "working" : gremlin.is_active ? "idle" : "disabled";

  return (
    <div
      className={`g-panel-recessed flex flex-wrap items-center justify-between gap-3 p-3.5 transition ${
        gremlin.is_active ? "hover:border-[var(--g-accent)]" : "opacity-55"
      }`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div className="shrink-0">
          <GremlinMascot gremlin={gremlin} state={mascotState} size={66} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display text-sm font-bold">{gremlin.name}</span>
            <span className="rounded-md border border-[var(--g-border)] bg-[var(--g-surface)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--g-text-muted)]">
              {gremlin.source === "default" ? "Core" : "Custom"}
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--g-text-secondary)]">{gremlin.role}</p>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {(gremlin.personality_traits || []).map((t) => (
              <span
                key={t}
                className="rounded border border-[var(--g-border)] bg-[var(--g-surface)] px-1.5 py-0.5 text-[10px] text-[var(--g-text-secondary)]"
              >
                {t}
              </span>
            ))}
            {(gremlin.focus_criteria || []).map((c) => (
              <span
                key={c}
                className="g-badge-accent rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold"
              >
                {c}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 text-xs">
        <button
          type="button"
          onClick={onTest}
          disabled={isTesting}
          className="g-btn-cta inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold disabled:opacity-50"
        >
          <FlaskConical className="h-3.5 w-3.5" />
          {isTesting ? "Testing..." : "Test"}
        </button>
        <button
          type="button"
          onClick={onEdit}
          className="g-btn-secondary !bg-[var(--g-surface)] inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold"
        >
          <Pencil className="h-3.5 w-3.5" />
          Edit
        </button>
        <button
          type="button"
          onClick={onToggle}
          className="g-btn-secondary !bg-[var(--g-surface)] inline-flex items-center gap-1 px-2.5 py-1.5 font-semibold"
        >
          <Power className="h-3.5 w-3.5" />
          {gremlin.is_active ? "Disable" : "Enable"}
        </button>
        {onDelete && (
          <button
            type="button"
            onClick={onDelete}
            className="g-badge-err inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-semibold transition hover:opacity-85"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
        )}
      </div>
    </div>
  );
}

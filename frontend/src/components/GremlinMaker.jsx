import { useEffect, useState } from "react";
import { apiRequest } from "../api";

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

  // Live Guardrail Middleware validation preview whenever draft form changes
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
      if (form.id) {
        await apiRequest(`/api/gremlins/${form.id}`, {
          method: "PATCH",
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
      } else {
        await apiRequest("/api/gremlins", {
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
      {/* Left: Gremlin Maker Form */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-5">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-white">
              {form.id ? `Edit ${form.name}` : "User-Defined Gremlin Maker"}
            </h2>
            <p className="text-xs text-slate-400">
              Create reusable specialist Gremlins with custom roles, personality traits, and judging criteria.
            </p>
          </div>
          {form.id && (
            <button
              type="button"
              onClick={() => setForm(EMPTY_FORM)}
              className="text-xs text-slate-400 hover:text-white"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Name
            </label>
            <input
              type="text"
              value={form.name}
              disabled={form.is_locked_role}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder='e.g. "Study Gremlin" or "Marketing Gremlin"'
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 disabled:opacity-60 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Analytical Role {form.is_locked_role && "(Locked for Default Gremlin)"}
            </label>
            <textarea
              rows={2}
              value={form.role}
              disabled={form.is_locked_role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
              placeholder="What specific part of the goal does this Gremlin analyze?"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 disabled:opacity-60 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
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
                    className={`rounded-md border px-2 py-0.5 text-xs ${
                      active
                        ? "border-violet-500 bg-violet-500/20 text-violet-200"
                        : "border-slate-700 bg-slate-950 text-slate-400"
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
                className="flex-1 rounded border border-slate-800 bg-slate-950 px-2.5 py-1 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  toggleTag("personality_traits", traitInput);
                  setTraitInput("");
                }}
                className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200"
              >
                Add
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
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
                    className={`rounded-md border px-2 py-0.5 text-xs ${
                      active
                        ? "border-sky-500 bg-sky-500/20 text-sky-200"
                        : "border-slate-700 bg-slate-950 text-slate-400"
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
                className="flex-1 rounded border border-slate-800 bg-slate-950 px-2.5 py-1 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  toggleTag("focus_criteria", criterionInput);
                  setCriterionInput("");
                }}
                className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200"
              >
                Add
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              Extra Instructions
            </label>
            <textarea
              rows={2}
              value={form.extra_instructions}
              onChange={(e) =>
                setForm({ ...form, extra_instructions: e.target.value })
              }
              placeholder="Special rules this Gremlin should follow..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          {/* Live Guardrail Middleware Verdict */}
          {validation && (
            <div
              className={`rounded-lg border p-3 text-xs ${
                validation.allowed
                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
                  : "border-rose-500/40 bg-rose-500/10 text-rose-200"
              }`}
            >
              <div className="font-semibold">
                Guardrail Middleware:{" "}
                {validation.allowed ? "Passed" : "Blocked"}
              </div>
              {validation.errors?.map((err, i) => (
                <div key={i} className="mt-1">
                  &bull; {err}
                </div>
              ))}
              {validation.warnings?.map((warn, i) => (
                <div key={i} className="mt-1 text-amber-300">
                  &#9888; {warn}
                </div>
              ))}
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={saving || (validation && !validation.allowed)}
            className="w-full rounded-lg bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving
              ? "Saving..."
              : form.id
              ? "Update Gremlin"
              : "Save Gremlin to Library"}
          </button>
        </form>
      </section>

      {/* Right: Library & Live Single-Gremlin Tester */}
      <section className="space-y-6 lg:col-span-7">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-white">
              Your Custom Gremlin Library ({userGremlins.length})
            </h2>
            <span className="text-xs text-slate-400">
              Reusable across any goal
            </span>
          </div>

          {userGremlins.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-800 p-6 text-center text-xs text-slate-400">
              No user-defined Gremlins yet. Create one using the Gremlin Maker on the left (e.g. &ldquo;Study Gremlin&rdquo;, &ldquo;Fitness Coach Gremlin&rdquo;).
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

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <h2 className="mb-3 text-base font-semibold text-white">
            Default Specialist Gremlins ({defaultGremlins.length})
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

        {/* Single-Gremlin Test Sandbox */}
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <h3 className="text-sm font-semibold text-white">
            Sandbox Test Goal (used by &ldquo;Test&rdquo; buttons above)
          </h3>
          <input
            type="text"
            value={testGoal}
            onChange={(e) => setTestGoal(e.target.value)}
            className="mt-2 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-200 focus:border-emerald-500 focus:outline-none"
          />

          {testResult && (
            <div className="mt-4 rounded-lg border border-emerald-500/30 bg-slate-950/90 p-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-emerald-300">
                  {testResult.name} Test Result
                </span>
                <span className="font-mono text-slate-400">
                  {testResult.latency_ms} ms &bull;{" "}
                  {testResult.usage?.total_tokens ?? "?"} tokens
                </span>
              </div>
              <p className="mt-2 text-slate-200">{testResult.analysis?.summary}</p>
              <ul className="mt-2 list-disc pl-4 text-slate-400">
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
  return (
    <div
      className={`rounded-lg border p-3.5 transition ${
        gremlin.is_active
          ? "border-slate-700 bg-slate-950/80"
          : "border-slate-800 bg-slate-950/30 opacity-60"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-white">
              {gremlin.name}
            </span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
              {gremlin.source === "default" ? "Default" : "Custom"}
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-300">{gremlin.role}</p>
          <div className="mt-2 flex flex-wrap gap-1">
            {(gremlin.personality_traits || []).map((t) => (
              <span
                key={t}
                className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] text-violet-200"
              >
                {t}
              </span>
            ))}
            {(gremlin.focus_criteria || []).map((c) => (
              <span
                key={c}
                className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] text-sky-200"
              >
                {c}
              </span>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={onTest}
            disabled={testingId === gremlin.id}
            className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
          >
            {testingId === gremlin.id ? "Testing..." : "Test"}
          </button>
          <button
            type="button"
            onClick={onEdit}
            className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700"
          >
            Edit
          </button>
          <button
            type="button"
            onClick={onToggle}
            className="rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-slate-300 hover:bg-slate-700"
          >
            {gremlin.is_active ? "Disable" : "Enable"}
          </button>
          {onDelete && (
            <button
              type="button"
              onClick={onDelete}
              className="rounded border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-rose-300 hover:bg-rose-500/20"
            >
              Delete
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

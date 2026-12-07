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
      {/* Left: Gremlin Maker Studio */}
      <section data-gremlin-guide="maker-form" className="rounded-2xl border border-[#E6E2D8] bg-white p-5 lg:col-span-5">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="font-serif-display text-lg font-medium text-[#141413]">
              {form.id ? `Edit ${form.name}` : "User-Defined Gremlin Maker"}
            </h2>
            <p className="text-xs text-[#6E6B63]">
              Design reusable Gremlins with live character &amp; guardrail checks.
            </p>
          </div>
          {form.id && (
            <button
              type="button"
              onClick={() => setForm(EMPTY_FORM)}
              className="rounded-lg border border-[#E2DDD2] bg-[#FAF9F6] px-2.5 py-1 text-xs font-medium text-[#141413] hover:bg-[#F0ECE1]"
            >
              Cancel Edit
            </button>
          )}
        </div>

        <div data-gremlin-guide="maker-preview" className="mb-4 flex items-center gap-4 rounded-xl border border-[#ECE8DF] bg-[#FAF9F6] p-3.5">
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
            <div className="truncate text-sm font-semibold text-[#141413]">
              {form.name.trim() || "New Custom Gremlin"}
            </div>
            <p className="mt-0.5 line-clamp-2 text-[11px] text-[#6E6B63]">
              {form.role.trim() || "Define its analytical role, traits, and focus criteria below."}
            </p>
            <div className="mt-2 flex flex-wrap gap-1">
              {form.focus_criteria.slice(0, 3).map((c) => (
                <span key={c} className="rounded border border-[#E2DDD2] bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#3D3C38]">
                  {c}
                </span>
              ))}
            </div>
          </div>
        </div>

        <form onSubmit={handleSave} className="space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-[#141413]">
              Name
            </label>
            <input
              type="text"
              value={form.name}
              disabled={form.is_locked_role}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              placeholder='e.g. "Study Gremlin" or "Marketing Gremlin"'
              className="w-full rounded-xl border border-[#E2DDD2] bg-[#FAF9F6] px-3 py-2 text-sm text-[#141413] disabled:opacity-60 focus:border-[#141413] focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#141413]">
              Analytical Role {form.is_locked_role && "(Locked for Default Gremlin)"}
            </label>
            <textarea
              rows={2}
              value={form.role}
              disabled={form.is_locked_role}
              onChange={(e) => setForm({ ...form, role: e.target.value })}
              placeholder="What specific part of the goal does this Gremlin analyze?"
              className="w-full rounded-xl border border-[#E2DDD2] bg-[#FAF9F6] px-3 py-2 text-xs text-[#141413] disabled:opacity-60 focus:border-[#141413] focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#141413]">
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
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                      active
                        ? "border-[#141413] bg-[#141413] text-white"
                        : "border-[#E2DDD2] bg-[#FAF9F6] text-[#5C5A54] hover:border-[#B8B2A6]"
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
                className="flex-1 rounded-lg border border-[#E2DDD2] bg-[#FAF9F6] px-2.5 py-1.5 text-xs text-[#141413] focus:border-[#141413] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  toggleTag("personality_traits", traitInput);
                  setTraitInput("");
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E2DDD2] bg-[#FAF9F6] px-3 py-1.5 text-xs font-semibold text-[#141413] hover:bg-[#F0ECE1]"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold text-[#141413]">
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
                    className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                      active
                        ? "border-[#C96442] bg-[#FBF2EE] text-[#9A4227]"
                        : "border-[#E2DDD2] bg-[#FAF9F6] text-[#5C5A54] hover:border-[#B8B2A6]"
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
                className="flex-1 rounded-lg border border-[#E2DDD2] bg-[#FAF9F6] px-2.5 py-1.5 text-xs text-[#141413] focus:border-[#141413] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  toggleTag("focus_criteria", criterionInput);
                  setCriterionInput("");
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-[#E2DDD2] bg-[#FAF9F6] px-3 py-1.5 text-xs font-semibold text-[#141413] hover:bg-[#F0ECE1]"
              >
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-[#141413]">
              Extra Instructions
            </label>
            <textarea
              rows={2}
              value={form.extra_instructions}
              onChange={(e) =>
                setForm({ ...form, extra_instructions: e.target.value })
              }
              placeholder="Special rules this Gremlin should follow..."
              className="w-full rounded-xl border border-[#E2DDD2] bg-[#FAF9F6] px-3 py-2 text-xs text-[#141413] focus:border-[#141413] focus:bg-white focus:outline-none"
            />
          </div>

          {validation && (
            <div
              className={`rounded-xl border p-3 text-xs ${
                validation.allowed
                  ? "border-[#BBF7D0] bg-[#F0FDF4] text-[#166534]"
                  : "border-[#E8C5C5] bg-[#FDF2F2] text-[#991B1B]"
              }`}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                {validation.allowed ? (
                  <ShieldCheck className="h-4 w-4 text-[#16A34A]" />
                ) : (
                  <ShieldAlert className="h-4 w-4 text-[#DC2626]" />
                )}
                Guardrail Middleware: {validation.allowed ? "Passed" : "Blocked"}
              </div>
              {validation.errors?.map((err, i) => (
                <div key={i} className="mt-1">&bull; {err}</div>
              ))}
              {validation.warnings?.map((warn, i) => (
                <div key={i} className="mt-1 text-[#9A4227]">&#9888; {warn}</div>
              ))}
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-[#E8C5C5] bg-[#FDF2F2] p-3 text-xs text-[#991B1B]">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={saving || (validation && !validation.allowed)}
            className="w-full rounded-xl bg-[#141413] px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-[#2C2C2A] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving
              ? "Saving..."
              : form.id
              ? "Update Gremlin"
              : "Save Gremlin to Library"}
          </button>
        </form>
      </section>

      {/* Right: Library & Sandbox Tester */}
      <section className="space-y-6 lg:col-span-7">
        <div data-gremlin-guide="maker-library" className="rounded-2xl border border-[#E6E2D8] bg-white p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-serif-display text-lg font-medium text-[#141413]">
              Your Custom Gremlin Library ({userGremlins.length})
            </h2>
            <span className="text-xs text-[#6E6B63]">Reusable across any goal</span>
          </div>

          {userGremlins.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#DFDAD0] bg-[#FAF9F6] p-6 text-center text-xs text-[#6E6B63]">
              No custom Gremlins yet. Create one using the Gremlin Maker on the left.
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

        <div className="rounded-2xl border border-[#E6E2D8] bg-white p-5">
          <h2 className="mb-3 font-serif-display text-lg font-medium text-[#141413]">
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

        <div data-gremlin-guide="maker-sandbox" className="rounded-2xl border border-[#E6E2D8] bg-white p-5">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-[#C96442]" />
            <h3 className="text-sm font-semibold text-[#141413]">
              Sandbox Test Goal (used by &ldquo;Test&rdquo; buttons above)
            </h3>
          </div>
          <input
            type="text"
            value={testGoal}
            onChange={(e) => setTestGoal(e.target.value)}
            className="mt-2.5 w-full rounded-xl border border-[#E2DDD2] bg-[#FAF9F6] px-3 py-2 text-xs text-[#141413] focus:border-[#141413] focus:bg-white focus:outline-none"
          />

          {testResult && (
            <div className="speech-pop mt-4 rounded-xl border border-[#E5E0D5] bg-[#FAF9F6] p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <GremlinMascot slug={testResult.slug} gremlin={testResult} state="happy" size={56} />
                  <span className="font-semibold text-[#141413]">
                    {testResult.name} Test Result
                  </span>
                </div>
                <span className="font-mono text-[#6E6B63]">
                  {testResult.latency_ms} ms &bull; {testResult.usage?.total_tokens ?? "?"} tokens
                </span>
              </div>
              <p className="mt-2 text-[#141413]">{testResult.analysis?.summary}</p>
              <ul className="mt-2 list-disc pl-4 text-[#4A4842]">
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
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3.5 transition ${
        gremlin.is_active
          ? "border-[#ECE8DF] bg-[#FAF9F6] hover:border-[#D4CFC3]"
          : "border-[#ECE8DF] bg-[#FAF9F6]/40 opacity-60"
      }`}
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <div className="shrink-0">
          <GremlinMascot gremlin={gremlin} state={mascotState} size={66} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-semibold text-[#141413]">{gremlin.name}</span>
            <span className="rounded-md border border-[#E2DDD2] bg-white px-1.5 py-0.5 text-[10px] font-medium text-[#5C5A54]">
              {gremlin.source === "default" ? "Default" : "Custom"}
            </span>
          </div>
          <p className="mt-1 text-xs text-[#4A4842]">{gremlin.role}</p>
          <div className="mt-1.5 flex flex-wrap gap-1">
            {(gremlin.personality_traits || []).map((t) => (
              <span
                key={t}
                className="rounded border border-[#E2DDD2] bg-white px-1.5 py-0.5 text-[10px] text-[#3D3C38]"
              >
                {t}
              </span>
            ))}
            {(gremlin.focus_criteria || []).map((c) => (
              <span
                key={c}
                className="rounded border border-[#EED3C8] bg-[#FBF2EE] px-1.5 py-0.5 text-[10px] text-[#9A4227]"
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
          className="inline-flex items-center gap-1 rounded-lg bg-[#141413] px-2.5 py-1.5 font-medium text-white hover:bg-[#2C2C2A] disabled:opacity-50"
        >
          <FlaskConical className="h-3.5 w-3.5" />
          {isTesting ? "Testing..." : "Test"}
        </button>
        <button
          type="button"
          onClick={onEdit}
          className="inline-flex items-center gap-1 rounded-lg border border-[#E2DDD2] bg-white px-2.5 py-1.5 font-medium text-[#141413] hover:bg-[#F0ECE1]"
        >
          <Pencil className="h-3.5 w-3.5" />
          Edit
        </button>
        <button
          type="button"
          onClick={onToggle}
          className="inline-flex items-center gap-1 rounded-lg border border-[#E2DDD2] bg-white px-2.5 py-1.5 font-medium text-[#5C5A54] hover:bg-[#F0ECE1]"
        >
          <Power className="h-3.5 w-3.5" />
          {gremlin.is_active ? "Disable" : "Enable"}
        </button>
        {onDelete && (
          <button
            type="button"
            onClick={onDelete}
            className="inline-flex items-center gap-1 rounded-lg border border-[#E8C5C5] bg-[#FDF2F2] px-2.5 py-1.5 font-medium text-[#991B1B] hover:bg-[#FCE6E6]"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
        )}
      </div>
    </div>
  );
}

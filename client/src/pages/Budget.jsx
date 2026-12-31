import React, { useEffect, useMemo, useState } from 'react';
import { useData, useToast, usePref } from '../store.jsx';
import { Card, Stat, Tabs, Segmented, Select, Field, MoneyInput, Modal, Empty, Meter, PercentInput, useConfirm, useSaving } from '../components/ui.jsx';
import { ChartCard, BarsChart, TimeChart } from '../components/charts.jsx';
import { IconPlus, IconChevronLeft, IconChevronRight } from '../components/icons.jsx';
import { budgetTotals, budgetByMonth, budgetVsActual, burnDown, projectSpending } from '../lib/budget.js';
import { dollars, money, pct } from '../lib/format.js';
import { MONTH_NAMES, formatDate } from '../lib/dates.js';
import { expenseCategoryOptions, subcategoryOptions } from '../lib/options.js';
import { estimatedAnnualNetIncome } from '../lib/projections.js';
import { paycheckTotals } from '../lib/spending.js';
import { buildBalanceIndex, valueAsOf } from '../lib/balances.js';

const lower = (s) => String(s ?? '').toLowerCase();
const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

function useBudget(year) {
  const { data, saveConfig } = useData();
  const budgets = data.config.budgets;
  const items = budgets[year]?.items || [];
  const save = (nextItems) => saveConfig('budgets', { ...budgets, [year]: { ...(budgets[year] || {}), items: nextItems } });
  const investmentItems = budgets[year]?.investmentItems || [];
  const saveInvestments = (nextItems) => saveConfig('budgets', { ...budgets, [year]: { ...(budgets[year] || {}), investmentItems: nextItems } });
  return { items, exists: !!budgets[year], save, budgets, investmentItems, saveInvestments };
}

function LineForm({ year, initial, index, onDone }) {
  const { data } = useData();
  const { items, save } = useBudget(year);
  const toast = useToast();
  const { saving, error, setError, run } = useSaving();
  const [f, setF] = useState(() => ({ category: '', subcategory: '', kind: 'variable', annual: '', months: [], notes: '', ...(initial || {}) }));
  const [entry, setEntry] = useState('monthly');
  const months = f.months?.length ? f.months : ALL;
  const perOccurrence = f.annual === '' ? '' : Math.round((f.annual / months.length) * 100) / 100;
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));

  const submit = async (e) => {
    e.preventDefault();
    if (!f.category) return setError('Choose a category');
    if (f.annual === '' || f.annual < 0) return setError('Enter an amount');
    const item = { ...f, annual: Number(f.annual), months: f.months?.length && f.months.length < 12 ? f.months : undefined };
    const next = items.slice();
    if (index !== undefined) next[index] = item;
    else next.push(item);
    const ok = await run(() => save(next)).catch(() => false);
    if (ok) {
      toast('Budget saved');
      onDone();
    }
  };

  const toggleMonth = (m) => {
    const cur = f.months?.length ? f.months : ALL;
    const next = cur.includes(m) ? cur.filter((x) => x !== m) : [...cur, m].sort((a, b) => a - b);
    if (next.length === 0) return;
    const per = perOccurrence;
    setF((x) => ({ ...x, months: next.length === 12 ? [] : next, annual: per === '' ? x.annual : Math.round(per * next.length * 100) / 100 }));
  };

  const subs = subcategoryOptions(data.config, f.category);
  return (
    <form className="form" onSubmit={submit}>
      <div className="form-grid">
        <Field label="Category">
          <Select value={f.category} onChange={(v) => setF((x) => ({ ...x, category: v, subcategory: '' }))} options={expenseCategoryOptions(data.config, initial?.category)} placeholder="Choose…" />
        </Field>
        <Field label="Subcategory" hint="Optional — leave blank to budget the whole category">
          <Select value={f.subcategory} onChange={(v) => set('subcategory', v)} options={subs} placeholder="Whole category" disabled={!subs.length} />
        </Field>
        <Field label="Type" className="full" hint={f.kind === 'fixed' ? 'Known, predictable bills (mortgage, insurance, subscriptions).' : 'Spending that varies month to month (groceries, dining, fuel).'}>
          <Segmented value={f.kind} onChange={(v) => set('kind', v)} options={[{ value: 'fixed', label: 'Fixed' }, { value: 'variable', label: 'Variable' }]} />
        </Field>
        <Field label="Due in months" className="full" hint={months.length === 12 ? 'Every month' : `${months.length} month${months.length > 1 ? 's' : ''} a year — the annual amount is split across these months`}>
          <div className="chips">
            {ALL.map((m) => (
              <button type="button" key={m} className={`chip ${months.includes(m) ? 'on' : ''}`} onClick={() => toggleMonth(m)}>
                {MONTH_NAMES[m - 1]}
              </button>
            ))}
            <button type="button" className="chip" onClick={() => setF((x) => ({ ...x, months: [], annual: perOccurrence === '' ? x.annual : Math.round(perOccurrence * 12 * 100) / 100 }))}>
              All
            </button>
          </div>
        </Field>
        <Field label={entry === 'annual' ? 'Amount per year' : months.length === 12 ? 'Amount per month' : 'Amount each time'}>
          {entry === 'annual' ? (
            <MoneyInput value={f.annual} onChange={(v) => set('annual', v)} />
          ) : (
            <MoneyInput value={perOccurrence} onChange={(v) => set('annual', v === '' ? '' : Math.round(v * months.length * 100) / 100)} />
          )}
        </Field>
        <Field label="Enter as">
          <Segmented value={entry} onChange={setEntry} options={[{ value: 'monthly', label: months.length === 12 ? 'Monthly' : 'Per occurrence' }, { value: 'annual', label: 'Annual' }]} />
        </Field>
      </div>
      <p className="small ink-2">
        {f.annual !== '' ? `${dollars(f.annual)} per year · ${money(f.annual / 12)} per month on average` : ' '}
      </p>
      {error && <div className="form-error">{error}</div>}
      <div className="form-actions">
        <button className="btn primary" type="submit" disabled={saving}>
          Save
        </button>
        <button className="btn ghost" type="button" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function optionValue(option) {
  return typeof option === 'string' ? option : String(option?.value ?? option?.label ?? '');
}

function getBudgetCompleteness(config, items) {
  const categories = expenseCategoryOptions(config)
    .map(optionValue)
    .filter(Boolean);

  return categories.map((category) => {
    const categoryItems = items.filter((item) => lower(item.category) === lower(category));
    const subcategories = subcategoryOptions(config, category).map(optionValue).filter(Boolean);
    const hasWholeCategory = categoryItems.some((item) => !String(item.subcategory ?? '').trim());
    const covered = new Set(
      categoryItems
        .map((item) => String(item.subcategory ?? '').trim())
        .filter(Boolean)
        .map(lower)
    );
    const missingSubcategories = hasWholeCategory
      ? []
      : subcategories.filter((subcategory) => !covered.has(lower(subcategory)));
    const mentioned = categoryItems.length > 0;
    const complete = mentioned && (hasWholeCategory || missingSubcategories.length === 0);

    return {
      category,
      mentioned,
      complete,
      hasWholeCategory,
      subcategoryCount: subcategories.length,
      coveredCount: hasWholeCategory ? subcategories.length : subcategories.length - missingSubcategories.length,
      missingSubcategories,
    };
  });
}

function BudgetCompleteness({ config, items, onQuickAdd }) {
  const [collapsed, setCollapsed] = useState(false);
  const results = getBudgetCompleteness(config, items);
  const completeCount = results.filter((result) => result.complete).length;
  const incomplete = results.filter((result) => result.mentioned && !result.complete);
  const missing = results.filter((result) => !result.mentioned);

  return (
    <Card
      title="Budget completeness"
      subtitle="Checks every expense category and its available subcategories. A Whole Category entry covers all subcategories."
      actions={
        <button
          className="btn sm ghost"
          type="button"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed((value) => !value)}
        >
          {collapsed ? 'Expand' : 'Collapse'}
        </button>
      }
    >
      {!collapsed && <>
      <div className="tiles">
        <Stat label="Complete" value={completeCount} sub={`of ${results.length} categories`} />
        <Stat label="Incomplete" value={incomplete.length} sub="Missing subcategories" />
        <Stat label="Missing" value={missing.length} sub="No budget entry" />
      </div>
      {results.length === 0 ? (
        <Empty title="No expense categories found">
          Check that your expense categories are configured.
        </Empty>
      ) : (
        <div className="list" style={{ marginTop: 16 }}>
          {results.map((result) => (
            <div className="list-item" key={result.category}>
              <div className="row between" style={{ alignItems: 'center', gap: 12 }}>
                <span className="cell-main">{result.category}</span>
                <span className="row" style={{ alignItems: 'center', gap: 8 }}>
                  {!result.mentioned && (
                    <button className="btn sm" type="button" onClick={() => onQuickAdd(result.category, '')}>
                      Add $0 category
                    </button>
                  )}
                  {result.complete ? (
                  <span className="badge accent">Complete</span>
                ) : result.mentioned ? (
                  <span className="badge warn">Incomplete</span>
                ) : (
                  <span className="badge bad">Missing category</span>
                )}
                </span>
              </div>
              {result.complete ? (
                <div className="small muted">
                  {result.hasWholeCategory
                    ? 'Whole Category entry covers all subcategories.'
                    : result.subcategoryCount
                      ? `All ${result.subcategoryCount} subcategories are budgeted.`
                      : 'Category budget entry is present; no subcategories are defined.'}
                </div>
              ) : (
                <div className="stack" style={{ gap: 8 }}>
                  {result.mentioned ? (
                    <div className="small muted">
                      {result.coveredCount} of {result.subcategoryCount} subcategories budgeted
                    </div>
                  ) : (
                    <div className="small muted">No budget line exists for this category or its subcategories.</div>
                  )}
                  {result.missingSubcategories.length > 0 && (
                    <div className="stack" style={{ gap: 6 }}>
                      {result.missingSubcategories.map((subcategory) => (
                        <div className="row between" key={subcategory} style={{ alignItems: 'center', gap: 12 }}>
                          <span className="small">{subcategory}</span>
                          <button className="btn sm" type="button" onClick={() => onQuickAdd(result.category, subcategory)}>
                            Add $0
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      </>}
    </Card>
  );
}

function Plan({ year, setTab }) {
  const { data, today, saveConfig } = useData();
  const { items, exists, save, budgets } = useBudget(year);
  const toast = useToast();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(null);
  const [cashGoal, setCashGoal] = useState(() => budgets[year]?.cashGoal ?? '');
  useEffect(() => setCashGoal(budgets[year]?.cashGoal ?? ''), [year, budgets[year]?.cashGoal]);
  const saveCashGoal = async () => {
    const value = cashGoal === '' ? null : Number(cashGoal);
    if (value !== null && (!Number.isFinite(value) || value < 0)) return toast('Enter a valid cash goal', 'error');
    try {
      await saveConfig('budgets', { ...budgets, [year]: { ...(budgets[year] || {}), cashGoal: value } });
      toast(`${year} cash goal saved`);
    } catch (err) { toast(err.message, 'error'); }
  };
  const totals = budgetTotals(items);
  const monthly = budgetByMonth(items);
  const incomeProjection = useMemo(() => {
    if (year !== today.slice(0, 4)) return null;

    return estimatedAnnualNetIncome({
      paychecks: data.records.paychecks,
      salary: data.records.salary,
      today,
    });
  }, [
    year,
    today,
    data.records.paychecks,
    data.records.salary,
  ]);

  const estimatedLeftover = incomeProjection
    ? incomeProjection.total - totals.total
    : null;
  const prevYear = String(Number(year) - 1);
  const balanceIndex = useMemo(() => buildBalanceIndex(data.records.balances), [data.records.balances]);

  // Use the final day of the selected budget year for historical comparisons.
  // For the current year, use today's recorded cash position.
  const cashAsOfDate = year === today.slice(0, 4) ? today : `${year}-12-31`;
  const cashBalance = data.config.accounts
    .filter((account) => !account.archived && ['checking', 'savings'].includes(account.type))
    .reduce((sum, account) => sum + (valueAsOf(balanceIndex, account.name, cashAsOfDate)?.balance ?? 0), 0);
  const cashGoalDelta = cashGoal === '' || cashGoal === null ? null : cashBalance - Number(cashGoal);

  const remove = async (i) => {
    if (!(await confirm({ title: 'Remove this budget line?', confirmLabel: 'Remove', danger: true }))) return;
    await save(items.filter((_, j) => j !== i));
    toast('Line removed');
  };
  const copyPrev = async () => {
    await save(budgets[prevYear].items);
    toast(`Copied ${prevYear} budget`);
  };

  const sorted = items.map((it, i) => ({ it, i })).sort((a, b) => (a.it.kind === b.it.kind ? b.it.annual - a.it.annual : a.it.kind === 'fixed' ? -1 : 1));

  return (
    <div className="stack">
      <div className="tiles">
        <Stat label={`${year} spend plan`} value={dollars(totals.total)} sub={`${items.length} line${items.length === 1 ? '' : 's'}`} />
        <Stat label="Fixed" value={dollars(totals.fixed)} sub={totals.total ? `${pct(totals.fixed / totals.total, 0)} of plan` : ''} />
        <Stat label="Variable" value={dollars(totals.variable)} sub={totals.total ? `${pct(totals.variable / totals.total, 0)} of plan` : ''} />
        <Stat label="Per month (avg)" value={dollars(totals.total / 12)} sub={`${dollars(totals.fixed / 12)} fixed + ${dollars(totals.variable / 12)} variable`} />
        <Stat label="Estimated leftover" value={estimatedLeftover !== null ? dollars(estimatedLeftover) : '—'} sub={incomeProjection ? `${dollars(incomeProjection.total)} estimated annual net income` : 'Available for the current year'} />
      </div>

      <Card title={`${year} cash goal`} subtitle="Combined balance of all checking and savings accounts. Saved separately with this year's budget.">
        <div className="row" style={{ alignItems: 'end', gap: 12 }}>
          <Field label="Annual cash goal" style={{ flex: 1 }}>
            <MoneyInput value={cashGoal} onChange={setCashGoal} />
          </Field>
          <button className="btn primary" type="button" onClick={saveCashGoal}>Save goal</button>
        </div>
        <p className="small muted" style={{ marginTop: 8 }}>Leave blank to remove the goal. Only checking and savings account balances are included.</p>
        {cashGoalDelta !== null && <div className="row between" style={{ marginTop: 12 }}>
          <span className="small ink-2">Cash as of {formatDate(cashAsOfDate)} · {dollars(cashBalance)}</span>
          <strong className={cashGoalDelta >= 0 ? 'good' : 'bad'}>{cashGoalDelta >= 0 ? 'Over' : 'Under'} goal by {dollars(Math.abs(cashGoalDelta))}</strong>
        </div>}
      </Card>

      <BudgetCompleteness
        config={data.config}
        items={items}
        onQuickAdd={async (category, subcategory) => {
          await save([...items, { category, subcategory, kind: 'variable', annual: 0 }]);
          toast(`Added $0 budget for ${subcategory || category}`);
        }}
      />

      <Card
        title="Annual spend plan"
        subtitle="Fixed and variable expectations by category"
        actions={
          <button className="btn primary sm" onClick={() => setEditing({})}>
            <IconPlus /> Add line
          </button>
        }
        flush
      >
        {!items.length ? (
          <Empty title={`No ${year} budget yet`}>
            <span>Add lines one at a time, or start from your actual spending.</span>
            <span className="row" style={{ justifyContent: 'center', marginTop: 12 }}>
              <button className="btn primary" onClick={() => setEditing({})}>
                Add a line
              </button>
              <button className="btn" onClick={() => setTab('next')}>
                Build from history
              </button>
              {budgets[prevYear] && (
                <button className="btn" onClick={copyPrev}>
                  Copy {prevYear}
                </button>
              )}
            </span>
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Type</th>
                  <th className="num">Per month</th>
                  <th className="num">Per year</th>
                  <th className="actions" />
                </tr>
              </thead>
              <tbody>
                {sorted.map(({ it, i }) => (
                  <tr key={i} className="clickable" onClick={() => setEditing({ item: it, index: i })}>
                    <td>
                      <div className="cell-main">{it.category}</div>
                      {it.subcategory && <div className="cell-sub">{it.subcategory}</div>}
                    </td>
                    <td>
                      <span className={`badge ${it.kind === 'fixed' ? 'accent' : ''}`}>{it.kind}</span>
                      {it.months?.length ? <div className="cell-sub">{it.months.map((m) => MONTH_NAMES[m - 1]).join(', ')}</div> : null}
                    </td>
                    <td className="num">{it.months?.length ? `${money(it.annual / it.months.length)} ×${it.months.length}` : money(it.annual / 12)}</td>
                    <td className="num">{dollars(it.annual)}</td>
                    <td className="actions">
                      <button
                        className="btn sm ghost danger"
                        onClick={(e) => {
                          e.stopPropagation();
                          remove(i);
                        }}
                        aria-label="Remove line"
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={2}>Total</td>
                  <td className="num">{money(totals.total / 12)}</td>
                  <td className="num">{dollars(totals.total)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>

      {items.length > 0 && (
        <ChartCard
          title="Monthly expectations"
          subtitle="What the plan expects you to spend each month"
          legend={[
            { label: 'Fixed', color: 'var(--s1)' },
            { label: 'Variable', color: 'var(--s2)' },
          ]}
          table={{
            columns: [
              { key: 'month', label: 'Month', format: (m) => MONTH_NAMES[m - 1] },
              { key: 'fixed', label: 'Fixed', num: true, format: money },
              { key: 'variable', label: 'Variable', num: true, format: money },
              { key: 'total', label: 'Total', num: true, format: money },
            ],
            rows: monthly,
          }}
        >
          <BarsChart
            data={monthly}
            xKey="month"
            stacked
            xFormat={(m) => MONTH_NAMES[m - 1]}
            series={[
              { key: 'fixed', label: 'Fixed', color: 'var(--s1)' },
              { key: 'variable', label: 'Variable', color: 'var(--s2)' },
            ]}
          />
        </ChartCard>
      )}

      {editing && (
        <Modal title={editing.item ? 'Edit budget line' : 'Add budget line'} onClose={() => setEditing(null)}>
          <LineForm year={year} initial={editing.item} index={editing.index} onDone={() => setEditing(null)} />
        </Modal>
      )}
    </div>
  );
}

const INVESTMENT_ACCOUNT_TYPES = [
  { value: 'brokerage', label: 'Brokerage' },
  { value: 'roth_ira', label: 'Roth IRA' },
  { value: '401k', label: '401(k)' },
  { value: 'roth_401k', label: 'Roth 401(k)' },
];

// These contributions are already deducted before paycheck net income is calculated.
const AFTER_TAX_INVESTMENT_ACCOUNT_TYPES = new Set(['brokerage', 'roth_ira']);

function InvestmentPlanForm({ items, onSave }) {
  const [draft, setDraft] = useState(() => Object.fromEntries(INVESTMENT_ACCOUNT_TYPES.map((t) => [t.value, String(items.find((x) => x.accountType === t.value)?.annual ?? '')])));
  const [saving, setSaving] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(INVESTMENT_ACCOUNT_TYPES.map((t) => ({ accountType: t.value, annual: Math.max(0, Number(draft[t.value]) || 0) })).filter((x) => x.annual > 0));
    } finally { setSaving(false); }
  };
  return <form className="form" onSubmit={submit}>
    <div className="form-grid">
      {INVESTMENT_ACCOUNT_TYPES.map((t) => <Field key={t.value} label={`${t.label} annual contribution plan`}>
        <MoneyInput value={draft[t.value]} onChange={(v) => setDraft((d) => ({ ...d, [t.value]: v }))} />
      </Field>)}
    </div>
    <div className="form-actions"><button className="btn primary" type="submit" disabled={saving}>Save investment plan</button></div>
  </form>;
}

function Allocation({ year }) {
  const { data, today } = useData();
  const { items, investmentItems, saveInvestments } = useBudget(year);
  const [editing, setEditing] = useState(false);
  const [editingExpense, setEditingExpense] = useState(null);
  const yearStart = `${year}-01-01`, yearEnd = `${year}-12-31`;
  const actualEnd = year === today.slice(0, 4) ? today : yearEnd;
  const expensePlan = budgetTotals(items).total;
  const investmentPlan = investmentItems.reduce((sum, item) => sum + (Number(item.annual) || 0), 0);
  const afterTaxInvestmentPlan = investmentItems.filter((item) => AFTER_TAX_INVESTMENT_ACCOUNT_TYPES.has(item.accountType)).reduce((sum, item) => sum + (Number(item.annual) || 0), 0);
  const netIncome = useMemo(() => {
    if (year === today.slice(0, 4)) return estimatedAnnualNetIncome({ paychecks: data.records.paychecks, salary: data.records.salary, today }).total;
    return data.records.paychecks.filter((p) => p.date >= yearStart && p.date <= actualEnd).reduce((sum, p) => sum + Math.max(0, paycheckTotals(p).net - paycheckTotals(p).reimbursements), 0);
  }, [year, today, data.records.paychecks, data.records.salary, yearStart, yearEnd]);
  const actualExpenses = data.records.expenses.filter((e) => e.date >= yearStart && e.date <= actualEnd).reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const accountByName = new Map(data.config.accounts.map((a) => [a.name, a]));
  const contributions = data.records.activity.filter((a) => a.date >= yearStart && a.date <= actualEnd && /^(contribution|contributions)$/i.test(String(a.category || '').trim()) && (Number(a.amount) !== 0) && INVESTMENT_ACCOUNT_TYPES.some((t) => t.value === accountByName.get(a.account)?.type));
  const actualInvestments = contributions.reduce((sum, a) => sum + Number(a.amount || 0), 0);
  const actualAfterTaxInvestments = contributions.filter((a) => AFTER_TAX_INVESTMENT_ACCOUNT_TYPES.has(accountByName.get(a.account)?.type)).reduce((sum, a) => sum + Number(a.amount || 0), 0);
  const contributionByType = Object.fromEntries(INVESTMENT_ACCOUNT_TYPES.map((t) => [t.value, contributions.filter((a) => accountByName.get(a.account)?.type === t.value).reduce((sum, a) => sum + Number(a.amount || 0), 0)]));
  const actualNet = data.records.paychecks.filter((p) => p.date >= yearStart && p.date <= actualEnd).reduce((sum, p) => sum + Math.max(0, paycheckTotals(p).net - paycheckTotals(p).reimbursements), 0);
  // 401(k) and Roth 401(k) payroll deductions are already reflected in net income.
  // Only subtract after-tax investment contributions from take-home cash flow.
  const plannedLeft = netIncome - expensePlan - afterTaxInvestmentPlan;
  const actualLeft = actualNet - actualExpenses - actualAfterTaxInvestments;
  const savePlan = async (next) => { await saveInvestments(next); setEditing(false); };
  return <div className="stack">
    <Card title="Income allocation" subtitle="401(k) and Roth 401(k) contributions are tracked in the investment plan but are not deducted again because paycheck net income already accounts for them.">
      <div className="tiles">
        <Stat label="Net income plan / estimate" value={dollars(netIncome)} sub={year === today.slice(0, 4) ? 'Full-year estimate from paychecks and salary' : 'Recorded paycheck net income'} />
        <Stat label="Expense plan" value={dollars(expensePlan)} sub="Existing expense budget lines" />
        <Stat label="Investment plan" value={dollars(investmentPlan)} sub="Planned annual contributions" />
        <Stat label="Planned remaining" value={dollars(plannedLeft)} sub="Net income − expenses − after-tax investments" />
      </div>
    </Card>
    <Card title="Investment contribution plan" subtitle="Set annual targets by account type. Actuals come from Account Activity entries categorized exactly as Contribution or Contributions." actions={<button className="btn primary sm" onClick={() => setEditing((v) => !v)}>{editing ? 'Close editor' : 'Edit plan'}</button>}>
      {editing ? <InvestmentPlanForm items={investmentItems} onSave={savePlan} /> : <div className="table-wrap"><table className="table"><thead><tr><th>Account type</th><th className="num">Planned / year</th><th className="num">Actual contributions</th><th className="num">Remaining</th></tr></thead><tbody>{INVESTMENT_ACCOUNT_TYPES.map((t) => { const planned = Number(investmentItems.find((x) => x.accountType === t.value)?.annual || 0); const actual = contributionByType[t.value] || 0; return <tr key={t.value}><td className="cell-main">{t.label}</td><td className="num">{dollars(planned)}</td><td className="num">{dollars(actual)}</td><td className="num">{dollars(planned - actual)}</td></tr>; })}</tbody><tfoot><tr><td>Total</td><td className="num">{dollars(investmentPlan)}</td><td className="num">{dollars(actualInvestments)}</td><td className="num">{dollars(investmentPlan - actualInvestments)}</td></tr></tfoot></table></div>}
    </Card>
    <Card title="Actual cash-flow comparison" subtitle="Recorded paycheck net income less recorded expenses and after-tax investment contributions. 401(k) and Roth 401(k) contributions are already reflected in paycheck net income.">
      <div className="tiles"><Stat label="Recorded net income" value={dollars(actualNet)} /><Stat label="Actual expenses" value={dollars(actualExpenses)} /><Stat label="Actual contributions" value={dollars(actualInvestments)} sub="All investment types, including payroll contributions" /><Stat label="Actual remaining" value={dollars(actualLeft)} sub="Net income − expenses − after-tax investments" /></div>
      {contributions.length === 0 && <p className="small muted">No qualifying investment contributions recorded for {year}.</p>}
    </Card>
    <Card title="Expense plan" subtitle="Manage planned expenses here. Contributions are not included." actions={<button className="btn primary sm" onClick={() => setEditingExpense({})}><IconPlus /> Add expense line</button>}>
      {!items.length ? <Empty title="No expense plan lines">Add your first expense line.</Empty> : <div className="table-wrap"><table className="table"><thead><tr><th>Expense category</th><th>Type</th><th className="num">Per year</th><th className="num">Per month</th></tr></thead><tbody>{items.map((it, i) => <tr key={`${it.category}-${it.subcategory || ''}-${i}`} className="clickable" onClick={() => setEditingExpense({ item: it, index: i })}><td><div className="cell-main">{it.category}</div>{it.subcategory && <div className="cell-sub">{it.subcategory}</div>}</td><td>{it.kind || 'variable'}</td><td className="num">{dollars(it.annual)}</td><td className="num">{dollars((Number(it.annual) || 0) / 12)}</td></tr>)}</tbody><tfoot><tr><td colSpan={2}>Total expense plan</td><td className="num">{dollars(expensePlan)}</td><td className="num">{dollars(expensePlan / 12)}</td></tr></tfoot></table></div>}
    </Card>
    {editingExpense && <Modal title={editingExpense.item ? 'Edit expense budget line' : 'Add expense budget line'} onClose={() => setEditingExpense(null)}><LineForm year={year} initial={editingExpense.item} index={editingExpense.index} onDone={() => setEditingExpense(null)} /></Modal>}
  </div>;
}

function comparisonFor(a, b) {
  const difference = b - a;
  const change = a === 0 ? (b === 0 ? 0 : null) : (difference / a) * 100;
  return { difference, change };
}

function ChangeValue({ a, b }) {
  const { difference, change } = comparisonFor(a, b);
  const label = change === null ? 'New (base $0)' : `${change > 0 ? '+' : ''}${change.toFixed(1)}%`;
  const tone = difference > 0 ? 'bad' : difference < 0 ? 'accent' : '';
  return (
    <span className="stack" style={{ alignItems: 'flex-end', gap: 2 }}>
      <strong className={tone ? `badge ${tone}` : 'badge'}>{label}</strong>
      <span className="small muted">{difference > 0 ? '+' : difference < 0 ? '−' : ''}{dollars(Math.abs(difference))}</span>
    </span>
  );
}

function BudgetCompare({ year }) {
  const { data } = useData();
  const budgets = data.config.budgets || {};
  const availableYears = [...new Set([...Object.keys(budgets), year, String(Number(year) - 1)])].sort();
  const [baseYear, setBaseYear] = useState(String(Number(year) - 1));
  const [compareYear, setCompareYear] = useState(year);
  useEffect(() => {
    setCompareYear(year);
    setBaseYear(String(Number(year) - 1));
  }, [year]);
  const baseItems = budgets[baseYear]?.items || [];
  const compareItems = budgets[compareYear]?.items || [];
  const expensesForYear = (selectedYear) => {
    const start = `${selectedYear}-01-01`;
    const end = `${selectedYear}-12-31`;

    return (data.records.expenses || []).filter((expense) => expense.date >= start && expense.date <= end);
  };

  const baseExpenses = expensesForYear(baseYear);
  const compareExpenses = expensesForYear(compareYear);

  const sumActualCategory = (expenses, category) =>
    expenses
      .filter((expense) => lower(expense.category) === lower(category))
      .reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0);

  const sumActualSubcategory = (expenses, category, subcategory) =>
    expenses
      .filter(
        (expense) =>
          lower(expense.category) === lower(category) &&
          lower(expense.subcategory) === lower(subcategory)
      )
      .reduce((sum, expense) => sum + (Number(expense.amount) || 0), 0);

  const spentBudget = (spent, budget) =>
    `${dollars(spent)} / ${dollars(budget)}`;
  const categories = expenseCategoryOptions(data.config).map(optionValue).filter(Boolean);
  const totalA = baseItems.reduce((sum, item) => sum + (Number(item.annual) || 0), 0);
  const totalB = compareItems.reduce((sum, item) => sum + (Number(item.annual) || 0), 0);
  const totalChange = comparisonFor(totalA, totalB);

  const sumCategory = (items, category) => items
    .filter((item) => lower(item.category) === lower(category))
    .reduce((sum, item) => sum + (Number(item.annual) || 0), 0);
  const sumSubcategory = (items, category, subcategory) => items
    .filter((item) => lower(item.category) === lower(category) && lower(item.subcategory) === lower(subcategory))
    .reduce((sum, item) => sum + (Number(item.annual) || 0), 0);

  return (
    <div className="stack">
      <Card title="Compare two budgets" subtitle="Compare annual planned amounts by category and subcategory. Percent change is measured from the first year to the second.">
        <div className="form-grid" style={{ maxWidth: 680 }}>
          <Field label="First year (baseline)">
            <Select value={baseYear} onChange={setBaseYear} options={availableYears.map((y) => ({ value: y, label: y }))} />
          </Field>
          <Field label="Second year (comparison)">
            <Select value={compareYear} onChange={setCompareYear} options={availableYears.map((y) => ({ value: y, label: y }))} />
          </Field>
        </div>
        <div className="tiles" style={{ marginTop: 16 }}>
          <Stat label={`${baseYear} total`} value={dollars(totalA)} />
          <Stat label={`${compareYear} total`} value={dollars(totalB)} />
          <Stat label="Overall change" value={totalChange.change === null ? 'New' : `${totalChange.change > 0 ? '+' : ''}${totalChange.change.toFixed(1)}%`} sub={`${totalChange.difference > 0 ? '+' : totalChange.difference < 0 ? '−' : ''}${dollars(Math.abs(totalChange.difference))}`} />
        </div>
        {!budgets[baseYear] && <p className="small muted">No saved budget for {baseYear}; its amounts are treated as $0.</p>}
        {!budgets[compareYear] && <p className="small muted">No saved budget for {compareYear}; its amounts are treated as $0.</p>}
      </Card>

      <Card title="Category and subcategory comparison" subtitle={`${baseYear} → ${compareYear}. Positive percentages mean the second year's budget is higher; negative means lower.`} flush>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Category / subcategory</th>
                <th className="num">{baseYear}</th>
                <th className="num">{compareYear}</th>
                <th className="num">Change</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((category) => {
                const a = sumCategory(baseItems, category);
                const b = sumCategory(compareItems, category);
                const subcategories = subcategoryOptions(data.config, category).map(optionValue).filter(Boolean);
                const relevantSubs = subcategories.filter((subcategory) =>
                  baseItems.some((item) => lower(item.category) === lower(category) && lower(item.subcategory) === lower(subcategory)) ||
                  compareItems.some((item) => lower(item.category) === lower(category) && lower(item.subcategory) === lower(subcategory))
                );
                const hasWholeA = baseItems.some((item) => lower(item.category) === lower(category) && !String(item.subcategory ?? '').trim());
                const hasWholeB = compareItems.some((item) => lower(item.category) === lower(category) && !String(item.subcategory ?? '').trim());
                return (
                  <React.Fragment key={category}>
                    <tr>
                      <td><strong>{category}</strong></td>
                      <td className="num">{spentBudget(sumActualCategory(baseExpenses, category), a)}</td>
                      <td className="num">{spentBudget(sumActualCategory(compareExpenses, category), b)}</td>
                      <td className="num"><ChangeValue a={a} b={b} /></td>
                    </tr>
                    {relevantSubs.map((subcategory) => {
                      const subA = sumSubcategory(baseItems, category, subcategory);
                      const subB = sumSubcategory(compareItems, category, subcategory);
                      return (
                        <tr key={`${category}-${subcategory}`}>
                          <td><span className="cell-sub" style={{ paddingLeft: 16 }}>↳ {subcategory}</span></td>
                          <td className="num">{spentBudget(sumActualSubcategory(baseExpenses, category, subcategory), subA)}</td>
                          <td className="num">{spentBudget(sumActualSubcategory(compareExpenses, category, subcategory), subB)}</td>
                          <td className="num"><ChangeValue a={subA} b={subB} /></td>
                        </tr>
                      );
                    })}
                    {(hasWholeA || hasWholeB) && (
                      <tr>
                        <td colSpan={4} className="small muted">Whole-category amount is included in the category total, but cannot be assigned to individual subcategories.</td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td>Total</td>
                <td className="num">{spentBudget(baseExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0), totalA)}</td>
                <td className="num">{spentBudget(compareExpenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0), totalB)}</td>
                <td className="num"><ChangeValue a={totalA} b={totalB} /></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>
      <p className="small muted">A positive change means an increase; a negative change means a decrease. If the first year's amount is $0 and the second year's amount is above $0, the percentage is undefined, so the row is marked “New” and the dollar difference is shown. Subcategory rows include only subcategories with an explicit budget entry in at least one of the selected years.</p>
    </div>
  );
}

function Track({ year }) {
  const { data, today } = useData();
  const { items } = useBudget(year);
  const isCurrent = today.startsWith(year);
  const [period, setPeriod] = usePref('budget.period', 'month');
  const [month, setMonth] = useState(isCurrent ? Number(today.slice(5, 7)) : 12);
  const [category, setCategory] = useState('');
  const m = period === 'month' ? month : null;

  const report = useMemo(() => budgetVsActual(items, data.records.expenses, { year: Number(year), month: m, today }), [items, data.records.expenses, year, m, today]);
  const burn = useMemo(() => burnDown(items, data.records.expenses, { year: Number(year), month: m, today, category: category || null }), [items, data.records.expenses, year, m, today, category]);
  const t = report.totals;
  const paceDiff = t.actual - t.expected;

  if (!items.length) {
    return (
      <Card>
        <Empty title={`No ${year} budget yet`}>Create a plan on the Plan tab to compare against actual spending.</Empty>
      </Card>
    );
  }

  return (
    <div className="stack">
      <div className="filter-bar">
        <Segmented value={period} onChange={setPeriod} options={[{ value: 'month', label: 'Month' }, { value: 'year', label: 'Year' }]} label="Period" />
        {period === 'month' && <Select small value={String(month)} onChange={(v) => setMonth(Number(v))} options={ALL.map((x) => ({ value: String(x), label: `${MONTH_NAMES[x - 1]} ${year}` }))} aria-label="Month" style={{ width: 'auto' }} />}
      </div>
      <div className="tiles">
        <Stat label="Budget" value={dollars(t.budget)} sub={period === 'month' ? `${MONTH_NAMES[month - 1]} ${year}` : `${year}`} />
        <Stat label="Spent" value={dollars(t.actual)} sub={t.budget ? `${pct(t.used, 0)} of budget` : ''} />
        <Stat label={t.remaining >= 0 ? 'Remaining' : 'Over budget'} value={dollars(Math.abs(t.remaining))} sub={report.elapsed < 1 && report.elapsed > 0 ? `${pct(1 - report.elapsed, 0)} of the ${period} left` : ''} />
        <Stat
          label="Pace"
          value={report.elapsed === 0 ? '—' : Math.abs(paceDiff) < 1 ? 'On track' : paceDiff > 0 ? `${dollars(paceDiff)} over` : `${dollars(-paceDiff)} under`}
          sub={report.elapsed === 0 ? 'Period has not started' : `Planned ${dollars(t.expected)} by ${report.elapsed >= 1 ? 'period end' : 'today'}`}
        />
      </div>

      <ChartCard
        title="Burn-down"
        subtitle="Budget remaining as you spend, against the planned pace"
        legend={[
          { label: 'Remaining (actual)', color: 'var(--s1)', type: 'line' },
          { label: 'Planned', color: 'var(--neutral-series)', type: 'dashed' },
        ]}
        actions={<Select small value={category} onChange={setCategory} options={report.rows.filter((r) => r.budget > 0).map((r) => ({ value: r.category, label: r.category }))} placeholder="All categories" aria-label="Category" style={{ width: 'auto' }} />}
      >
        <TimeChart
          data={burn.points}
          xKey="label"
          zeroLine
          labelFormat={(l, p) => (period === 'month' ? (l === '0' ? 'Start' : formatDate(p?.key)) : l)}
          series={[
            { key: 'planned', label: 'Planned', color: 'var(--neutral-series)', dashed: true },
            { key: 'remaining', label: 'Remaining', color: 'var(--s1)' },
          ]}
        />
      </ChartCard>

      <Card title="By category" subtitle="The tick marks where spending should be by today">
        <div className="list">
          {report.rows.map((r) => {
            const over = r.budget > 0 && r.actual > r.budget;
            return (
              <div className="list-item" key={r.category} style={{ display: 'block' }}>
                <div className="row between" style={{ marginBottom: 6 }}>
                  <span className="cell-main">
                    {r.category}{' '}
                    {r.budget === 0 && r.actual > 0 && <span className="badge warn">unbudgeted</span>}
                    {over && <span className="badge bad">over by {dollars(r.actual - r.budget)}</span>}
                  </span>
                  <span className="small tabular">
                    <strong>{dollars(r.actual)}</strong> <span className="muted">of {dollars(r.budget)}</span>
                  </span>
                </div>
                <Meter value={r.actual} max={r.budget} pace={report.elapsed > 0 && report.elapsed < 1 ? r.expected : null} label={`${r.category} spending`} />
                {r.subs.length > 0 && r.subs.some((s) => s.budget > 0) && (
                  <div className="small muted" style={{ marginTop: 4 }}>
                    {r.subs.map((s) => `${s.subcategory}: ${dollars(s.actual)}${s.budget ? ` / ${dollars(s.budget)}` : ''}`).join(' · ')}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Card>
    </div>
  );
}

function NextYear({ year }) {
  const { data, today, saveConfig } = useData();
  const toast = useToast();
  const confirm = useConfirm();
  const settings = data.config.settings;
  const target = String(Number(year) + 1);
  const isCurrent = today.startsWith(year);
  const [basis, setBasis] = useState(isCurrent ? 'trailing' : 'calendar');
  const [adj, setAdj] = useState(settings.budget.projectionAdjustment);
  const [catAdj, setCatAdj] = useState(settings.budget.categoryAdjustments || {});

  const proj = useMemo(
    () => projectSpending(data.records.expenses, { basis, today, year: Number(year), adjustment: Number(adj) || 0, categoryAdjustments: catAdj }),
    [data.records.expenses, basis, today, year, adj, catAdj],
  );
  const existing = data.config.budgets[target];

  const persist = async (nextAdj = adj, nextCat = catAdj) => {
    const clean = Object.fromEntries(Object.entries(nextCat).filter(([, v]) => v !== '' && v !== null && Number.isFinite(Number(v))).map(([k, v]) => [k, Number(v)]));
    await saveConfig('settings', { ...settings, budget: { ...settings.budget, projectionAdjustment: Number(nextAdj) || 0, categoryAdjustments: clean } });
  };

  const create = async () => {
    if (existing && !(await confirm({ title: `Replace the ${target} budget?`, message: `${target} already has ${existing.items.length} lines. They will be replaced with this projection.`, confirmLabel: 'Replace', danger: true }))) return;
    const current = data.config.budgets[year]?.items || [];
    const items = proj.rows
      .filter((r) => r.projected > 0)
      .map((r) => {
        const prev = current.find((c) => lower(c.category) === lower(r.category) && !c.subcategory);
        return { category: r.category, subcategory: '', kind: prev?.kind || 'variable', annual: Math.round(r.projected), ...(prev?.months ? { months: prev.months } : {}) };
      });
    await persist();
    await saveConfig('budgets', { ...data.config.budgets, [target]: { items } });
    toast(`Created ${target} budget with ${items.length} lines`);
  };

  return (
    <div className="stack">
      <Card title={`Project ${target} spending`} subtitle="Start from one year of actual spending and adjust by a percentage">
        <div className="form-grid" style={{ maxWidth: 640 }}>
          <Field label="Based on">
            <Segmented
              value={basis}
              onChange={setBasis}
              options={[
                { value: 'trailing', label: 'Last 12 months' },
                { value: 'calendar', label: `${year} actual` },
              ]}
            />
          </Field>
          <Field label="Adjust all categories by" hint="e.g. 3 for inflation; override per category below">
            <PercentInput value={adj} onChange={setAdj} onBlur={() => persist()} />
          </Field>
        </div>
        <p className="small muted" style={{ marginTop: 10 }}>
          {formatDate(proj.start)} – {formatDate(proj.end)}
          {proj.factor !== 1 && proj.coveredDays ? ` · only ${Math.round(proj.coveredDays / 30.4)} months of data, scaled up to a full year` : ''}
        </p>
      </Card>

      <Card flush>
        {proj.rows.length === 0 ? (
          <Empty title="No spending in this period">Log expenses to project next year's budget.</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="num">{basis === 'trailing' ? 'Last 12 mo' : year}</th>
                  <th className="num" style={{ width: 120 }}>
                    Adjust
                  </th>
                  <th className="num">{target} projected</th>
                  {existing && <th className="num hide-mobile">{target} budget</th>}
                </tr>
              </thead>
              <tbody>
                {proj.rows.map((r) => {
                  const key = Object.keys(catAdj).find((k) => lower(k) === lower(r.category)) || r.category;
                  const budgeted = existing?.items.filter((i) => lower(i.category) === lower(r.category)).reduce((s, i) => s + i.annual, 0);
                  return (
                    <tr key={r.category}>
                      <td className="cell-main">{r.category}</td>
                      <td className="num">{dollars(r.basis)}</td>
                      <td className="num">
                        <PercentInput
                          value={catAdj[key] ?? ''}
                          placeholder={String(adj)}
                          onChange={(v) => setCatAdj((c) => ({ ...c, [key]: v }))}
                          onBlur={() => persist()}
                          aria-label={`${r.category} adjustment`}
                          style={{ height: 32, textAlign: 'right' }}
                        />
                      </td>
                      <td className="num">
                        <strong>{dollars(r.projected)}</strong>
                      </td>
                      {existing && <td className="num hide-mobile">{budgeted ? dollars(budgeted) : '—'}</td>}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td>Total</td>
                  <td className="num">{dollars(proj.totals.basis)}</td>
                  <td className="num muted">{proj.totals.basis ? `${(((proj.totals.projected / proj.totals.basis) - 1) * 100).toFixed(1)}%` : ''}</td>
                  <td className="num">{dollars(proj.totals.projected)}</td>
                  {existing && <td className="num hide-mobile">{dollars(budgetTotals(existing.items).total)}</td>}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>
      {proj.rows.length > 0 && (
        <div className="form-actions">
          <button className="btn primary" onClick={create}>
            {existing ? `Replace ${target} budget with this projection` : `Create ${target} budget from this projection`}
          </button>
          <span className="small muted">Fixed/variable types and due months carry over from {year} where they exist.</span>
        </div>
      )}
    </div>
  );
}

export default function Budget() {
  const { data, today } = useData();
  const [year, setYear] = useState(today.slice(0, 4));
  const [tab, setTab] = usePref('budget.tab', 'track');
  const hasBudget = !!data.config.budgets[year];
  const activeTab = !hasBudget && tab === 'track' ? 'plan' : tab;

  return (
    <div>
      <div className="row" style={{ marginBottom: 8 }}>
        <button className="btn icon sm" onClick={() => setYear(String(Number(year) - 1))} aria-label="Previous year">
          <IconChevronLeft />
        </button>
        <h2 style={{ minWidth: 56, textAlign: 'center' }}>{year}</h2>
        <button className="btn icon sm" onClick={() => setYear(String(Number(year) + 1))} aria-label="Next year">
          <IconChevronRight />
        </button>
        {year !== today.slice(0, 4) && (
          <button className="btn sm ghost" onClick={() => setYear(today.slice(0, 4))}>
            This year
          </button>
        )}
      </div>
      <Tabs
        value={activeTab}
        onChange={setTab}
        options={[
          { value: 'track', label: 'Budget vs actual' },
          { value: 'plan', label: 'Plan' },
          { value: 'allocation', label: 'Income & investments' },
          { value: 'compare', label: 'Compare budgets' },
          { value: 'next', label: `Project ${Number(year) + 1}` },
        ]}
      />
      {activeTab === 'plan' && <Plan year={year} setTab={setTab} />}
      {activeTab === 'allocation' && <Allocation year={year} />}
      {activeTab === 'track' && <Track year={year} />}
      {activeTab === 'compare' && <BudgetCompare year={year} />}
      {activeTab === 'next' && <NextYear year={year} />}
    </div>
  );
}

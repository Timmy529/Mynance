import React, { useMemo, useState } from 'react';
import { useData, usePref } from '../store.jsx';
import { Card, Stat, Tabs, Segmented, Select, Empty, Field } from '../components/ui.jsx';
import { ChartCard, BarsChart, TimeChart, Donut, RankedBars, colorMap, NEUTRAL } from '../components/charts.jsx';
import { computeCore, ledger } from '../lib/metrics.js';
import { expenseBreakdown, averages, monthlyCashflow } from '../lib/spending.js';
import { dailySnapshots, monthlyInvestmentReturns, annualizeReturns, cumulativeReturn, buildBalanceIndex, snapshot, valueAsOf, calculateTWRR } from '../lib/balances.js';
import { dollars, money, pct, signedPct, signedDollars, privacyText } from '../lib/format.js';
import { monthKey, monthLabel, monthLabelLong, addMonthKey, addDays } from '../lib/dates.js';
import { categoryOrder } from '../lib/options.js';
import { isInvestmentType, accountTypeInfo } from '@shared/accountTypes.js';

const lower = (s) => String(s ?? '').toLowerCase();

function rangeFor(range, today, firstDate) {
  const y = today.slice(0, 4);
  if (range === 'ytd') return { start: `${y}-01-01`, end: today };
  // Whole calendar months, ending with the current (partial) month.
  if (range === '12m') return { start: `${addMonthKey(monthKey(today), -11)}-01`, end: today };
  if (range === '24m') return { start: `${addMonthKey(monthKey(today), -23)}-01`, end: today };
  if (range === 'all') return { start: firstDate || `${y}-01-01`, end: today };
  if (/^\d{4}$/.test(range)) return { start: `${range}-01-01`, end: range === y ? today : `${range}-12-31` };
  return { start: `${y}-01-01`, end: today };
}

function firstRecordDate(records) {
  let min = null;
  for (const list of [records.expenses, records.paychecks, records.balances, records.activity]) for (const r of list) if (r.date && (!min || r.date < min)) min = r.date;
  return min;
}

const DIM_PLURAL = { category: 'categories', subcategory: 'subcategories', vendor: 'vendors', payment_method: 'accounts / payment methods' };
const DIM_SINGULAR = { category: 'category', subcategory: 'subcategory', vendor: 'vendor', payment_method: 'account / payment method' };

// ---------------- Spending ----------------
function Spending({ start, end, exclude }) {
  const { data, today } = useData();
  const [showIncomeRatio, setShowIncomeRatio] = useState(false);
  const [incomeYear, setIncomeYear] = useState(today.slice(0, 4));
  const incomeYears = [...new Set([...data.records.expenses, ...data.records.paychecks].filter((r) => r.date && r.date <= today).map((r) => r.date.slice(0, 4)))].sort().reverse();
  const incomeYearEnd = incomeYear === today.slice(0, 4) ? today : `${incomeYear}-12-31`;
  const incomeMonths = Number(incomeYearEnd.slice(5, 7));
  const incomeAverages = useMemo(() => averages(ledger(data), `${incomeYear}-01-01`, incomeYearEnd, { exclude }), [data, incomeYear, incomeYearEnd, exclude]);
  const incomeExpenses = useMemo(() => expenseBreakdown(data.records.expenses, { start: `${incomeYear}-01-01`, end: incomeYearEnd, by: null, exclude }), [data.records.expenses, incomeYear, incomeYearEnd, exclude]);
  const categoryIncomeRows = useMemo(() => {
    const totals = new Map();
    for (const r of data.records.expenses) {
      if (!r.date || r.date < `${incomeYear}-01-01` || r.date > incomeYearEnd || exclude.some((x) => lower(x) === lower(r.category))) continue;
      const name = String(r.category || 'Uncategorized');
      totals.set(name, (totals.get(name) || 0) + (Number(r.amount) || 0));
    }
    return [...totals.entries()].map(([name, total]) => ({ name, total })).sort((a, b) => b.total - a.total);
  }, [data.records.expenses, incomeYear, incomeYearEnd, exclude]);
  const annualizedGross = incomeAverages.income.monthlyGross * incomeMonths;
  const annualizedNet = incomeAverages.income.monthly * incomeMonths;
  const expenseToGross = annualizedGross > 0 ? incomeExpenses.grandTotal / annualizedGross : null;
  const expenseToNet = annualizedNet > 0 ? incomeExpenses.grandTotal / annualizedNet : null;
  const [period, setPeriod] = usePref('metrics.period', 'month');
  const [by, setBy] = usePref('metrics.by', 'category');
  const breakdown = useMemo(() => expenseBreakdown(data.records.expenses, { start, end, period, by: by === 'total' ? null : by, exclude }), [data.records.expenses, start, end, period, by, exclude]);
  const byCategory = useMemo(() => expenseBreakdown(data.records.expenses, { start, end, period, by: 'category', exclude, topN: 100 }), [data.records.expenses, start, end, period, exclude]);
  const stable = by === 'category' ? categoryOrder(data.config) : by === 'payment_method' ? [...data.config.accounts.map((a) => a.name), ...data.config.paymentMethods.map((p) => p.name)] : breakdown.names;
  const colors = colorMap(breakdown.names, stable);
  const series = by === 'total' ? [{ key: 'Total', label: 'Total spend', color: 'var(--s1)' }] : breakdown.names.map((n) => ({ key: n, label: n, color: colors[n] }));
  const avg = averages(ledger(data), start, end, { exclude });
  const ranked = (by === 'total' ? byCategory : breakdown).totals;
  const rankedColors = by === 'total' ? colorMap(byCategory.names, categoryOrder(data.config)) : colors;
  const fmtPeriod = (p) => (period === 'year' ? p : monthLabel(p));

  return (
    <div className="stack">
      <div className="tiles">
        <Stat label="Total spent" value={dollars(breakdown.grandTotal)} sub={exclude.length ? `excluding ${exclude.join(', ')}` : 'all categories'} />
        <Stat label="Per month" value={dollars(avg.spending.monthlyCustom)} sub={`core ${dollars(avg.spending.monthlyCore)} · all ${dollars(avg.spending.monthlyAll)}`} />
        <Stat label="Per day" value={money(avg.spendDays ? avg.spending.custom / avg.spendDays : null)} sub={`over ${avg.spendDays} days`} />
        <Stat label="Largest category" value={byCategory.totals[0]?.name || '—'} sub={byCategory.totals[0] ? `${dollars(byCategory.totals[0].total)} · ${pct(byCategory.totals[0].total / (byCategory.grandTotal || 1), 0)}` : ''} />
      </div>
      <div className="filter-bar" style={{ marginBottom: 0 }}>
        <Segmented value={period} onChange={setPeriod} options={[{ value: 'month', label: 'By month' }, { value: 'year', label: 'By year' }]} label="Group by" />
        <Segmented
          value={by}
          onChange={setBy}
          label="Break down by"
          options={[
            { value: 'total', label: 'Total' },
            { value: 'category', label: 'Category' },
            { value: 'payment_method', label: 'Account' },
            { value: 'subcategory', label: 'Subcategory' },
            { value: 'vendor', label: 'Vendor' },
          ]}
        />
        <button className={`btn sm ${showIncomeRatio ? '' : 'ghost'}`} onClick={() => setShowIncomeRatio((v) => !v)} aria-expanded={showIncomeRatio}>
          {showIncomeRatio ? 'Hide income percentages' : 'Expenses as % of income'}
        </button>
      </div>
      <div className="grid-12">
        <ChartCard
          className="span-8"
          title={`Expenses by ${period}`}
          subtitle={by === 'total' ? 'Total spending' : breakdown.names.includes('Other') ? `Top ${breakdown.names.length - 1} ${DIM_PLURAL[by]}, the rest grouped as Other` : `By ${DIM_SINGULAR[by]}`}
          legend={series.map((s) => ({ label: s.label, color: s.color }))}
          table={{
            columns: [{ key: 'period', label: period === 'year' ? 'Year' : 'Month', format: fmtPeriod }, ...series.map((s) => ({ key: s.key, label: s.label, num: true, format: dollars })), ...(by !== 'total' ? [{ key: 'total', label: 'Total', num: true, format: dollars }] : [])],
            rows: breakdown.rows,
          }}
        >
          {breakdown.rows.length ? <BarsChart data={breakdown.rows} xKey="period" stacked={by !== 'total'} xFormat={fmtPeriod} labelFormat={(p) => (period === 'year' ? p : monthLabelLong(p))} series={series} height={300} /> : <Empty>No expenses in this range.</Empty>}
        </ChartCard>
        <Card className="span-4" title={`Total by ${by === 'total' ? 'category' : DIM_SINGULAR[by]}`} subtitle={`${dollars(breakdown.grandTotal)} in range`}>
          <div style={{ maxHeight: 340, overflowY: 'auto' }}>
            <RankedBars items={ranked.slice(0, 25).map((t) => ({ name: t.name, value: t.total, color: rankedColors[t.name] || NEUTRAL }))} />
          </div>
        </Card>
      </div>
      {showIncomeRatio && (
        <Card title={`Expenses as a percentage of income · ${incomeYear}`} subtitle="Recorded expenses compared with gross and net income for the selected calendar year.">
          <div className="filter-bar" style={{ marginBottom: 16 }}>
            <Select small value={incomeYear} onChange={setIncomeYear} aria-label="Income comparison year" style={{ width: 'auto' }} options={(incomeYears.length ? incomeYears : [today.slice(0, 4)]).map((y) => ({ value: y, label: y }))} />
          </div>
          <div className="tiles">
            <Stat label="Total expenses" value={dollars(incomeExpenses.grandTotal)} />
            <Stat label="Expenses ÷ gross income" value={pct(expenseToGross)} sub={`Gross income ${dollars(annualizedGross)}`} />
            <Stat label="Expenses ÷ net income" value={pct(expenseToNet)} sub={`Net income ${dollars(annualizedNet)}`} />
          </div>
          <h3 style={{ marginTop: 20, marginBottom: 8 }}>Category share of income</h3>
          <p className="small muted" style={{ marginBottom: 12 }}>Each category's expenses as a percentage of total gross and net income for {incomeYear}.</p>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Category</th>
                  <th className="num">Expenses</th>
                  <th className="num">% of gross income</th>
                  <th className="num">% of net income</th>
                </tr>
              </thead>
              <tbody>
                {categoryIncomeRows.length ? categoryIncomeRows.map((row) => (
                  <tr key={row.name}>
                    <td>{row.name}</td>
                    <td className="num">{dollars(row.total)}</td>
                    <td className="num">{pct(annualizedGross > 0 ? row.total / annualizedGross : null)}</td>
                    <td className="num">{pct(annualizedNet > 0 ? row.total / annualizedNet : null)}</td>
                  </tr>
                )) : <tr><td colSpan={4} className="small muted">No expenses recorded for this year.</td></tr>}
              </tbody>
              <tfoot>
                <tr>
                  <td><strong>Total</strong></td>
                  <td className="num">{dollars(incomeExpenses.grandTotal)}</td>
                  <td className="num">{pct(expenseToGross)}</td>
                  <td className="num">{pct(expenseToNet)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          <p className="small muted" style={{ marginTop: 12 }}>Net income uses take-home pay plus other income. The current year is measured year-to-date.</p>
        </Card>
      )}
    </div>
  );
}


// ---------------- Year-over-year expense comparison ----------------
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

function ExpenseCompare({ exclude }) {
  const { data, today } = useData();
  const expenseYears = useMemo(() => {
    const ys = [...new Set(data.records.expenses
      .filter((r) => r.date && r.date <= today)
      .map((r) => r.date.slice(0, 4)))].sort();
    return ys.length ? ys : [today.slice(0, 4)];
  }, [data.records.expenses, today]);
  const [baseYear, setBaseYear] = useState(() => {
    const ys = [...new Set(data.records.expenses.filter((r) => r.date && r.date <= today).map((r) => r.date.slice(0, 4)))].sort();
    return ys.length > 1 ? ys[ys.length - 2] : (ys[0] || today.slice(0, 4));
  });
  const [compareYear, setCompareYear] = useState(() => {
    const ys = [...new Set(data.records.expenses.filter((r) => r.date && r.date <= today).map((r) => r.date.slice(0, 4)))].sort();
    return ys[ys.length - 1] || today.slice(0, 4);
  });

  const yearTotals = useMemo(() => {
    const totals = { [baseYear]: 0, [compareYear]: 0 };
    for (const r of data.records.expenses) {
      if (!r.date || r.date > today || exclude.some((x) => lower(x) === lower(r.category))) continue;
      const y = r.date.slice(0, 4);
      if (y === baseYear || y === compareYear) totals[y] = (totals[y] || 0) + (Number(r.amount) || 0);
    }
    return totals;
  }, [data.records.expenses, today, exclude, baseYear, compareYear]);

  const categories = data.config.categories.expense
    .filter((c) => !exclude.some((x) => lower(x) === lower(c.name)))
    .map((c) => c.name);
  const sum = (year, category, subcategory) => data.records.expenses.reduce((total, r) => {
    if (!r.date || r.date > today || r.date.slice(0, 4) !== year ||
        lower(r.category) !== lower(category) ||
        exclude.some((x) => lower(x) === lower(r.category))) return total;
    if (subcategory !== null && lower(r.subcategory) !== lower(subcategory)) return total;
    return total + (Number(r.amount) || 0);
  }, 0);
  const totalA = yearTotals[baseYear] || 0;
  const totalB = yearTotals[compareYear] || 0;
  const overall = comparisonFor(totalA, totalB);

  return (
    <div className="stack">
      <Card title="Compare expenses by year" subtitle="Compare actual recorded expenses by category and subcategory. Positive changes mean spending increased; negative changes mean spending decreased.">
        <div className="form-grid" style={{ maxWidth: 680 }}>
          <Field label="First year (baseline)">
            <Select value={baseYear} onChange={setBaseYear} options={expenseYears.map((y) => ({ value: y, label: y }))} />
          </Field>
          <Field label="Second year (comparison)">
            <Select value={compareYear} onChange={setCompareYear} options={expenseYears.map((y) => ({ value: y, label: y }))} />
          </Field>
        </div>
        <div className="tiles" style={{ marginTop: 16 }}>
          <Stat label={`${baseYear} total`} value={dollars(totalA)} />
          <Stat label={`${compareYear} total`} value={dollars(totalB)} />
          <Stat label="Overall change" value={overall.change === null ? 'New' : `${overall.change > 0 ? '+' : ''}${overall.change.toFixed(1)}%`} sub={`${overall.difference > 0 ? '+' : overall.difference < 0 ? '−' : ''}${dollars(Math.abs(overall.difference))}`} />
        </div>
      </Card>

      <Card title="Category and subcategory comparison" subtitle={`${baseYear} → ${compareYear}. A zero baseline with spending in the comparison year is marked “New”.`} flush>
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
                const a = sum(baseYear, category, null);
                const b = sum(compareYear, category, null);
                const subcategories = [...new Set(data.records.expenses
                  .filter((r) => lower(r.category) === lower(category) && String(r.subcategory ?? '').trim())
                  .map((r) => String(r.subcategory).trim()))].sort((x, y) => x.localeCompare(y));
                const wholeA = data.records.expenses.some((r) => r.date?.slice(0, 4) === baseYear && lower(r.category) === lower(category) && !String(r.subcategory ?? '').trim());
                const wholeB = data.records.expenses.some((r) => r.date?.slice(0, 4) === compareYear && lower(r.category) === lower(category) && !String(r.subcategory ?? '').trim());
                return (
                  <React.Fragment key={category}>
                    <tr>
                      <td><strong>{category}</strong></td>
                      <td className="num">{dollars(a)}</td>
                      <td className="num">{dollars(b)}</td>
                      <td className="num"><ChangeValue a={a} b={b} /></td>
                    </tr>
                    {subcategories.map((subcategory) => {
                      const subA = sum(baseYear, category, subcategory);
                      const subB = sum(compareYear, category, subcategory);
                      return (
                        <tr key={`${category}-${subcategory}`}>
                          <td><span className="cell-sub" style={{ paddingLeft: 16 }}>↳ {subcategory}</span></td>
                          <td className="num">{dollars(subA)}</td>
                          <td className="num">{dollars(subB)}</td>
                          <td className="num"><ChangeValue a={subA} b={subB} /></td>
                        </tr>
                      );
                    })}
                    {(wholeA || wholeB) && (
                      <tr>
                        <td colSpan={4} className="small muted">Some expenses are recorded without a subcategory; they are included in the category total.</td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td><strong>Total</strong></td>
                <td className="num">{dollars(totalA)}</td>
                <td className="num">{dollars(totalB)}</td>
                <td className="num"><ChangeValue a={totalA} b={totalB} /></td>
              </tr>
            </tfoot>
          </table>
        </div>
      </Card>
    </div>
  );
}

// ---------------- Income & savings ----------------
function IncomeSavings({ start, end, exclude }) {
  const { data } = useData();
  const avg = useMemo(() => averages(ledger(data), start, end, { exclude }), [data, start, end, exclude]);
  const rows = useMemo(() => monthlyCashflow(ledger(data), monthKey(start), monthKey(end), { exclude }), [data, start, end]);
  const withRate = rows.map((r) => ({ ...r, rate: r.savingsRate === null ? null : r.savingsRate }));

  return (
    <div className="stack">
      <div className="tiles">
        <Stat label="Average daily spend" value={money(avg.spending.dailyCustom)} sub={`core ${money(avg.spending.dailyCore)}`} />
        <Stat label="Average monthly spend" value={dollars(avg.spending.monthlyCustom)} sub={`core ${dollars(avg.spending.monthlyCore)}`} />
        <Stat label="Average daily income" value={money(avg.income.daily)} sub="take-home + other income" />
        <Stat label="Average monthly income" value={dollars(avg.income.monthly)} sub={`gross ${dollars(avg.income.monthlyGross)}`} />
        <Stat label="Saved of income" value={pct(avg.savingsRate)} sub="incl. 401(k)/HSA from paychecks" />
        <Stat label="Retirement from paychecks" value={dollars(avg.income.retirement)} sub="in range" />
      </div>
      <ChartCard
        title="Income vs expenses"
        subtitle="Monthly take-home pay plus other income, against spending"
        legend={[
          { label: 'Income', color: 'var(--s1)' },
          { label: 'Expenses', color: 'var(--s2)' },
        ]}
        table={{
          columns: [
            { key: 'month', label: 'Month', format: monthLabelLong },
            { key: 'income', label: 'Income', num: true, format: dollars },
            { key: 'retirement', label: '401(k)/HSA', num: true, format: dollars },
            { key: 'expenses', label: 'Expenses', num: true, format: dollars },
            { key: 'core', label: 'Core', num: true, format: dollars },
            { key: 'saved', label: 'Saved', num: true, format: dollars },
            { key: 'savingsRate', label: 'Rate', num: true, format: (v) => pct(v) },
          ],
          rows,
        }}
      >
        <BarsChart
          data={rows}
          xKey="month"
          xFormat={(k) => monthLabel(k)}
          labelFormat={monthLabelLong}
          series={[
            { key: 'income', label: 'Income', color: 'var(--s1)' },
            { key: 'expenses', label: 'Expenses', color: 'var(--s2)' },
          ]}
        />
      </ChartCard>
      <ChartCard title="Percent of income saved" subtitle="(income + paycheck retirement savings − expenses) ÷ (income + paycheck retirement savings)">
        <TimeChart
          data={withRate}
          xKey="month"
          xFormat={(k) => monthLabel(k)}
          labelFormat={monthLabelLong}
          yFormat={(v) => `${Math.round(v * 100)}%`}
          valueFormat={(v) => pct(v)}
          zeroLine
          series={[{ key: 'rate', label: 'Saved', color: 'var(--s1)' }]}
        />
      </ChartCard>
    </div>
  );
}

// ---------------- Investments ----------------
function Investments({ start, end }) {
  const { data, today } = useData();
  const [scope, setScope] = usePref('metrics.invScope', 'all');
  const invAccounts = data.config.accounts.filter((a) => isInvestmentType(a.type));
  const institutions = [...new Set(invAccounts.map((a) => String(a.institution || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const accounts = useMemo(() => {
    if (scope === 'all') return invAccounts;
    if (scope === 'retirement' || scope === 'brokerage') return invAccounts.filter((a) => accountTypeInfo(a.type).group === scope);
    if (scope.startsWith('institution:')) return invAccounts.filter((a) => String(a.institution || '').trim() === scope.slice(12));
    return invAccounts.filter((a) => a.name === scope);
  }, [scope, invAccounts]);

  const index = useMemo(() => buildBalanceIndex(data.records.balances), [data.records.balances]);
  const startDate = start;
  const endDate = end < today ? end : today;
  const series = useMemo(() => dailySnapshots(accounts, index, startDate, endDate), [accounts, index, startDate, endDate]);
  const returns = useMemo(() => monthlyInvestmentReturns(accounts, index, data.records.activity, monthKey(startDate), monthKey(endDate), today), [accounts, index, data.records.activity, startDate, endDate, today]);
  const timeframeContributions = returns.reduce((sum, row) => sum + row.flows, 0);
  const selected = snapshot(accounts, index, today).totals;
  const overall = snapshot(data.config.accounts, index, today).totals;
  const value = selected.investments;
  const contributed = selected.contributed;
  const totalGain = returns.reduce((sum, row) => sum + row.gain, 0);
  const hasContrib = series.some((row) => row.contributed !== null);
  const twrr = useMemo(() => {
    const balances = series.map((row) => row.value);
    const contributions = series.map((row) => row.contributed);

    return calculateTWRR(balances, contributions);
  }, [series]);

  if (!invAccounts.length) {
    return (
      <Card>
        <Empty title="No investment accounts" action={<a className="btn primary" href="#/settings?tab=accounts">Add accounts</a>}>
          Add brokerage, Roth IRA, 401(k) or other investment accounts in Settings.
        </Empty>
      </Card>
    );
  }

  return (
    <div className="stack">
      <div className="filter-bar" style={{ marginBottom: 0 }}>
        <Select
          small
          value={scope}
          onChange={setScope}
          aria-label="Accounts"
          style={{ width: 'auto' }}
          options={[
            { value: 'all', label: 'All investments' },
            { value: 'retirement', label: 'Retirement accounts' },
            { value: 'brokerage', label: 'Brokerage accounts' },
            ...(institutions.length ? [{ group: 'Institutions', options: institutions.map((name) => ({ value: `institution:${name}`, label: name })) }] : []),
            { group: 'Accounts', options: invAccounts.map((a) => ({ value: a.name, label: a.name })) },
          ]}
        />
      </div>
      <div className="tiles">
        <Stat label="Current value" value={dollars(value)} />
        <Stat label="Total contributed" value={contributed ? dollars(contributed) : '—'} sub={contributed ? `${dollars(value - contributed)} gain (${pct((value - contributed) / contributed)})` : 'Record contributions with balances'} />
        <Stat label="Contributions in range" value={signedDollars(timeframeContributions)} sub="Net investment contributions for selected timeframe" />
        <Stat label="Gain in range" value={signedDollars(totalGain)} sub={`cumulative ${signedPct(cumulativeReturn(returns))}`} />
        <Stat label="Time-weighted return" value={signedPct(twrr.totalTWRR)} sub={`Annualized ${signedPct(twrr.annualizedTWRR)}`} />
        <Stat label="Retirement share of investments" value={pct(selected.investments ? selected.retirement / selected.investments : null)} sub={`${dollars(selected.retirement)} of ${dollars(selected.investments)}`} />
        <Stat label="Investments share of net worth" value={pct(overall.netWorth > 0 ? selected.investments / overall.netWorth : null)} sub={`${pct(overall.assets ? selected.investments / overall.assets : null)} of total assets`} />
      </div>
      <ChartCard
        title="Contributions vs value"
        subtitle="What you put in compared with what it's worth"
        legend={[
          { label: 'Value', color: 'var(--s1)', type: 'line' },
          { label: 'Contributed', color: 'var(--s2)', type: 'line' },
        ]}
        table={{
          columns: [
            { key: 'date', label: 'Date' },
            { key: 'value', label: 'Value', num: true, format: dollars },
            { key: 'contributed', label: 'Contributed', num: true, format: (v) => (v != null ? dollars(v) : '—') },
            { key: 'gain', label: 'Gain', num: true, format: (v, r) => (r.contributed ? dollars(r.value - r.contributed) : '—') },
          ],
          rows: series,
        }}
      >
        <TimeChart
          data={series}
          xKey="date"
          xFormat={(date) => date.slice(5)}
          labelFormat={(date) => date}
          series={[{ key: 'value', label: 'Value', color: 'var(--s1)', area: true }, ...(hasContrib ? [{ key: 'contributed', label: 'Contributed', color: 'var(--s2)' }] : [])]}
          height={300}
        />
      </ChartCard>
      <ChartCard
        title="Monthly gain"
        subtitle="Monthly performance from the first day of the month (or first available account observation) through the last available day of the month, net of contributions"
        table={{
          columns: [
            { key: 'month', label: 'Month', format: monthLabelLong },
            { key: 'start', label: 'Start', num: true, format: dollars },
            { key: 'flows', label: 'Contributions', num: true, format: signedDollars },
            { key: 'end', label: 'End', num: true, format: dollars },
            { key: 'gain', label: 'Gain', num: true, format: signedDollars },
            { key: 'return', label: 'Gain %', num: true, format: (v) => signedPct(v, 2) },
          ],
          rows: returns.slice().reverse(),
        }}
      >
        {returns.length ? (
          <BarsChart
            data={returns}
            xKey="month"
            xFormat={(k) => monthLabel(k)}
            labelFormat={monthLabelLong}
            yFormat={(v) => privacyText(`${(v * 100).toFixed(0)}%`)}
            valueFormat={(v) => signedPct(v, 2)}
            zeroLine
            series={[{ key: 'return', label: 'Gain', color: 'var(--s1)' }]}
            cellColor={(d) => (d.return < 0 ? 'var(--s8)' : 'var(--s1)')}
          />
        ) : (
          <Empty>Record investment balances to see monthly gains.</Empty>
        )}
      </ChartCard>
    </div>
  );
}

// ---------------- Net worth ----------------
function NetWorth() {
  const { data, today } = useData();
  const [homeMode, setHomeMode] = usePref('metrics.homeMode', 'equity');
  const [growthStartYear, setGrowthStartYear] = useState(null);
  const [growthEndYear, setGrowthEndYear] = useState(null);
  const core = useMemo(() => computeCore(data, today), [data, today]);

  // Include archived accounts: their balances remain part of historical net worth.
  const accounts = data.config.accounts;
  const index = useMemo(() => buildBalanceIndex(data.records.balances), [data.records.balances]);
  const firstBalanceDate = useMemo(() => {
    const names = new Set(accounts.map((a) => lower(a.name)));
    return data.records.balances
      .filter((r) => r.date && names.has(lower(r.account)))
      .reduce((earliest, r) => (!earliest || r.date < earliest ? r.date : earliest), null);
  }, [accounts, data.records.balances]);

  const dailySeries = useMemo(() => {
    if (!firstBalanceDate) return [];
    const rows = [];
    for (let date = firstBalanceDate; date <= today; date = addDays(date, 1)) {
      let assets = 0;
      let liabilities = 0;
      let hasBalance = false;
      for (const account of accounts) {
        if (account.type === 'kids') continue;
        const record = valueAsOf(index, account.name, date);
        if (!record || record.balance === null || record.balance === undefined) continue;
        const balance = Number(record.balance);
        if (!Number.isFinite(balance)) continue;
        hasBalance = true;
        if (accountTypeInfo(account.type).liability) liabilities += Math.abs(balance);
        else assets += balance;
      }
      if (hasBalance) rows.push({ date, assets, liabilities, netWorth: assets - liabilities });
    }
    return rows;
  }, [accounts, index, firstBalanceDate, today]);

  // The same year selectors drive both the growth comparison and daily chart.
  const years = [...new Set(dailySeries.map((r) => r.date.slice(0, 4)))];
  const defaultStartYear = years[0] ?? today.slice(0, 4);
  const defaultEndYear = years[years.length - 1] ?? today.slice(0, 4);
  const validStartYear = years.includes(String(growthStartYear)) ? String(growthStartYear) : defaultStartYear;
  const validEndYear = years.includes(String(growthEndYear)) && String(growthEndYear) >= validStartYear ? String(growthEndYear) : defaultEndYear;
  const selectedStartDate = `${validStartYear}-01-01`;
  const selectedEndDate = validEndYear === today.slice(0, 4) ? today : `${validEndYear}-12-31`;
  const visibleDailySeries = dailySeries.filter((r) => r.date >= selectedStartDate && r.date <= selectedEndDate);
  const latestDaily = visibleDailySeries[visibleDailySeries.length - 1];
  const firstVisible = visibleDailySeries[0];
  const lastVisible = latestDaily;
  const rangeChange = firstVisible && lastVisible ? lastVisible.netWorth - firstVisible.netWorth : null;
  const t = core.current.totals;
  const homeValue = homeMode === 'equity' ? Math.max(0, t.homeEquity) : t.home;
  const relationship = [
    { name: homeMode === 'equity' ? 'Home equity' : 'Home value', value: homeValue, color: 'var(--s1)' },
    { name: 'Retirement', value: Math.max(0, t.retirement), color: 'var(--s2)' },
    { name: 'Brokerage', value: Math.max(0, t.brokerage), color: 'var(--s3)' },
    { name: 'Cash', value: Math.max(0, t.cash), color: 'var(--s4)' },
  ];
  const assetRows = core.current.rows.filter((r) => !r.info.liability && (r.value || 0) > 0).sort((a, b) => b.value - a.value);
  const top = assetRows.slice(0, 7);
  const rest = assetRows.slice(7).reduce((sum, r) => sum + r.value, 0);
  const order = accounts.map((a) => a.name);
  const colors = colorMap(top.map((r) => r.account.name), order);
  const accountsPie = [...top.map((r) => ({ name: r.account.name, value: r.value, color: colors[r.account.name] })), ...(rest > 0 ? [{ name: 'Other', value: rest, color: NEUTRAL }] : [])];

  const growthStartRow = visibleDailySeries[0];
  const growthEndRow = visibleDailySeries[visibleDailySeries.length - 1];
  const startValue = growthStartRow?.netWorth ?? null;
  const endValue = growthEndRow?.netWorth ?? null;
  const growthDifference = startValue !== null && endValue !== null ? endValue - startValue : null;
  const growthPercent = startValue !== null && startValue !== 0 && growthDifference !== null ? growthDifference / Math.abs(startValue) : null;

  return (
    <div className="stack">
      <div className="tiles">
        <Stat label="Net worth" value={dollars(latestDaily?.netWorth ?? t.netWorth)} sub={rangeChange === null ? '' : `${signedDollars(rangeChange)} in selected range`} />
        <Stat label="Total assets" value={dollars(latestDaily?.assets ?? t.assets)} />
        <Stat label="Total liabilities" value={dollars(latestDaily?.liabilities ?? t.liabilities)} />
        <Stat label="Home equity" value={dollars(t.homeEquity)} sub={t.home ? `${pct(t.homeEquity / t.home)} of ${dollars(t.home)} home value` : 'Add a Home account'} />
      </div>

      <Card title="Net worth growth" subtitle="The selected start and end years control both this comparison and the daily chart below.">
        <div className="filter-bar">
          <Select small value={validStartYear} onChange={setGrowthStartYear}
            options={years.filter((year) => year <= validEndYear).map((year) => ({ value: year, label: `Start ${year}` }))}
            aria-label="Start year" style={{ width: 'auto' }} />
          <Select small value={validEndYear} onChange={setGrowthEndYear}
            options={years.filter((year) => year >= validStartYear).map((year) => ({ value: year, label: `End ${year}` }))}
            aria-label="End year" style={{ width: 'auto' }} />
        </div>
        <div className="tiles" style={{ marginTop: 20 }}>
          <Stat label="Starting net worth" value={startValue === null ? '—' : dollars(startValue)} sub={startValue === null ? 'No balance history in selected period' : `${validStartYear} · first available day`} />
          <Stat label="Ending net worth" value={endValue === null ? '—' : dollars(endValue)} sub={endValue === null ? 'No balance history in selected period' : selectedEndDate === today ? `As of today · ${today}` : `${validEndYear} · last available day`} />
          <Stat label="Net worth change" value={growthDifference === null ? '—' : signedDollars(growthDifference)} />
          <Stat label="Percentage change" value={growthPercent === null ? 'N/A' : signedPct(growthPercent, 2)} />
        </div>
      </Card>

      <ChartCard
        title="Daily net worth over time"
        subtitle={`Daily values · ${validStartYear} through ${validEndYear} · Each account's latest recorded balance is carried forward, including archived accounts`}
        legend={[{ label: 'Net worth', color: 'var(--s1)', type: 'line' }]}
        table={{
          columns: [
            { key: 'date', label: 'Date' },
            { key: 'netWorth', label: 'Net worth', num: true, format: dollars },
            { key: 'assets', label: 'Assets', num: true, format: dollars },
            { key: 'liabilities', label: 'Liabilities', num: true, format: dollars },
          ],
          rows: visibleDailySeries.slice().reverse(),
        }}
      >
        {visibleDailySeries.length ? (
          <TimeChart
            data={visibleDailySeries}
            xKey="date"
            xFormat={(date) => date.slice(5)}
            labelFormat={(date) => date}
            height={300}
            series={[{ key: 'netWorth', label: 'Net worth', color: 'var(--s1)', area: true }]}
          />
        ) : (
          <Empty>No balance history is available in this date range.</Empty>
        )}
      </ChartCard>

      <div className="grid-12">
        <Card className="span-6" title="Home vs retirement vs brokerage vs cash" actions={<Segmented value={homeMode} onChange={setHomeMode} options={[{ value: 'equity', label: 'Equity' }, { value: 'value', label: 'Value' }]} label="Home" />}>
          <Donut data={relationship} centerLabel="Total" centerValue={dollars(relationship.reduce((sum, row) => sum + row.value, 0))} />
        </Card>
        <Card className="span-6" title="All accounts" subtitle="Share of total assets by account">
          <Donut data={accountsPie} centerLabel="Assets" centerValue={dollars(t.assets)} />
        </Card>
      </div>
    </div>
  );
}

export default function Metrics() {
  const { data, today } = useData();
  const [tab, setTab] = usePref('metrics.tab', 'spending');
  const [range, setRange] = usePref('metrics.range', '12m');
  const [exclude, setExclude] = usePref('metrics.exclude', []);
  const rollupExclude = [...exclude, ...data.config.categories.expense.filter((c) => c.excludeFromReimbursements).map((c) => c.name)];
  const [showExclude, setShowExclude] = useState(false);
  const first = useMemo(() => firstRecordDate(data.records), [data.records]);
  const { start, end } = rangeFor(range, today, first);
  const years = useMemo(() => {
    const ys = new Set();
    for (const list of [data.records.expenses, data.records.balances, data.records.paychecks]) for (const r of list) if (r.date) ys.add(r.date.slice(0, 4));
    return [...ys].sort().reverse();
  }, [data.records]);
  const cats = data.config.categories.expense.map((c) => c.name);

  return (
    <div>
      <Tabs
        value={tab}
        onChange={setTab}
        options={[
          { value: 'spending', label: 'Spending' },
          { value: 'expenseCompare', label: 'Year comparison' },
          { value: 'income', label: 'Income & savings' },
          { value: 'investments', label: 'Investments' },
          { value: 'networth', label: 'Net Worth' },
        ]}
      />
      {tab !== 'expenseCompare' && tab !== 'networth' && <div className="filter-bar">
        <Select
          small
          value={range}
          onChange={setRange}
          aria-label="Date range"
          style={{ width: 'auto' }}
          options={[
            { value: 'ytd', label: 'Year to date' },
            { value: '12m', label: 'Last 12 months' },
            { value: '24m', label: 'Last 24 months' },
            { value: 'all', label: 'All time' },
            ...years.map((y) => ({ value: y, label: y })),
          ]}
        />
        {(tab === 'spending' || tab === 'income') && (
          <>
            <button className={`btn sm ${exclude.length ? '' : 'ghost'}`} onClick={() => setShowExclude((v) => !v)} aria-expanded={showExclude}>
              {exclude.length ? `Excluding ${exclude.length} categor${exclude.length > 1 ? 'ies' : 'y'}` : 'Exclude categories'}
            </button>
            <button className="link-btn small" onClick={() => setExclude(cats)}>None</button>
            <button className="link-btn small" onClick={() => setExclude([])}>All</button>
          </>
        )}
      </div>}
      {showExclude && (tab === 'spending' || tab === 'income') && (
        <div className="chips" style={{ marginBottom: 16 }}>
          {cats.map((c) => {
            const off = exclude.some((x) => lower(x) === lower(c));
            return (
              <button key={c} className={`chip ${off ? 'off' : ''}`} onClick={() => setExclude(off ? exclude.filter((x) => lower(x) !== lower(c)) : [...exclude, c])}>
                {c}
              </button>
            );
          })}
        </div>
      )}
      {tab === 'spending' && <Spending start={start} end={end} exclude={rollupExclude} />}
      {tab === 'expenseCompare' && <ExpenseCompare exclude={rollupExclude} />}
      {tab === 'income' && <IncomeSavings start={start} end={end} exclude={rollupExclude} />}
      {tab === 'investments' && <Investments start={start} end={end} />}
      {tab === 'networth' && <NetWorth />}
    </div>
  );
}

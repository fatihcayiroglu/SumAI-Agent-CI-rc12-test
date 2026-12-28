// The Agensi commercial profile must describe the unchanged plan catalog faithfully, keep every
// plan available, and never claim an enforcement mechanism Agensi does not document.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {PLANS,PLAN_IDS,FOUNDER_LIFETIME_LIMIT} from '../../package/scripts/plans.mjs';
import {buildDistribution} from '../build.mjs';

const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'..','..');
const profile=JSON.parse(readFileSync(join(ROOT,'agensi','commercial-profile.json'),'utf8'));

test('every existing plan is either the primary listing or kept for future activation',()=>{
  const used=[profile.primaryListing.monthly.plan,profile.primaryListing.yearly.plan,...profile.deferredPlans.map(p=>p.plan)];
  assert.deepEqual([...used].sort(),[...PLAN_IDS].sort());
  for(const p of profile.deferredPlans){assert.equal(p.status,'kept_for_future_activation');assert.ok(p.reason.length>20&&p.activationRequires.length>10);}
});

test('the primary subscription listing uses the unchanged plan prices',()=>{
  assert.equal(profile.primaryListing.model,'subscription');
  assert.equal(profile.primaryListing.monthly.priceUsd,PLANS.pro_monthly.priceUsd);
  assert.equal(profile.primaryListing.yearly.priceUsd,PLANS.pro_annual.priceUsd);
  assert.equal(PLANS.pro_monthly.billing,'monthly');assert.equal(PLANS.pro_annual.billing,'annual');
});

test('the primary listing fits the documented Agensi pricing rules',()=>{
  const rules=profile.agensiPricingRules;
  assert.ok(PLANS.pro_monthly.priceUsd>=rules.subscriptionMinimumMonthlyUsd);
  const discount=(1-PLANS.pro_annual.priceUsd/(12*PLANS.pro_monthly.priceUsd))*100;
  assert.ok(discount>=rules.yearlyDiscountPercent.min&&discount<=rules.yearlyDiscountPercent.max);
  assert.equal(Math.round(discount*100)/100,33.27);
  assert.match(profile.primaryListing.yearly.note,/33\.27%/);
  // The whole-percent alternatives quoted to the owner are computed, not guessed.
  const at=p=>Math.round(12*PLANS.pro_monthly.priceUsd*(1-p/100)*100)/100;
  assert.match(profile.primaryListing.yearly.note,new RegExp(`\\$${at(33).toFixed(2)} \\(33%\\)`));
  assert.match(profile.primaryListing.yearly.note,new RegExp(`\\$${at(34).toFixed(2)} \\(34%\\)`));

  // The owner's submission setting: exact discount if accepted, else 34%; never above the plan price.
  const set=profile.primaryListing.yearly.submissionSetting;
  assert.equal(set.ifFractionsAccepted.discountPercent,Math.round(discount*100)/100);
  assert.equal(set.ifFractionsAccepted.priceUsd,PLANS.pro_annual.priceUsd);
  assert.equal(set.ifOnlyWholePercentages.discountPercent,34);
  assert.ok(Number.isInteger(set.ifOnlyWholePercentages.discountPercent));
  assert.equal(set.ifOnlyWholePercentages.priceUsd,at(34));
  assert.ok(set.ifOnlyWholePercentages.priceUsd<=PLANS.pro_annual.priceUsd);
});

test('unsupported commercial features are listed and no enforcement is claimed',()=>{
  const ids=profile.unsupportedOnAgensi.map(u=>u.feature);
  for(const f of ['entitlement_check','usage_quota_enforcement','sales_cap','license_keys'])assert.ok(ids.includes(f),f);
  assert.equal(profile.enforcement,'agensi_purchase_flow_only');
  const founder=profile.deferredPlans.find(p=>p.plan==='founder_lifetime');
  assert.match(founder.reason,new RegExp(`${FOUNDER_LIFETIME_LIMIT} buyers`));
  const free=profile.deferredPlans.find(p=>p.plan==='free');
  assert.match(free.reason,new RegExp(`${PLANS.free.totalTasksPerMonth} tasks and ${PLANS.free.advancedTasksPerMonth} advanced tasks`));
});

test('the shipped skill tells buyers that plans, quotas and licences are not enforced inside it',()=>{
  const skill=buildDistribution().files['SKILL.md'];
  assert.match(skill,/plans, task quotas and signed licenses are not enforced inside this skill/);
  assert.ok(!/entitlement API|sales cap is enforced|quota is enforced by Agensi/i.test(skill));
});

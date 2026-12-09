using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.Json;
using Cfh.Rules;
using Xunit;

namespace Cfh.Plugins.Tests
{
    public class DonationRuleTests
    {
        private static DonationLine D(string date, decimal value) => new DonationLine { Id = Guid.NewGuid(), ReceivedDate = DateTime.Parse(date), Value = value };

        [Theory]
        [InlineData(500.00, false)]
        [InlineData(500.01, true)]
        public void BR01_relevant_only_above_minimum(decimal value, bool expected) => Assert.Equal(expected, DonationRules.IsRelevant(value, 500m));

        [Fact]
        public void TC214_1_crossing_threshold_makes_both_reportable()
        {
            var r = DonationRules.Aggregate(new[] { D("2026-02-10", 6000m), D("2026-05-20", 5000.01m) }, 500m, 11000m);
            Assert.All(r, x => Assert.True(x.IsReportable));
            Assert.All(r, x => Assert.Equal(11000.01m, x.YearTotal));
        }

        [Fact]
        public void TC214_2_exactly_at_threshold_is_not_reportable()
        {
            var r = DonationRules.Aggregate(new[] { D("2026-02-10", 6000m), D("2026-05-20", 5000m) }, 500m, 11000m);
            Assert.All(r, x => Assert.False(x.IsReportable));
        }

        [Fact]
        public void TC214_3_years_do_not_combine()
        {
            var r = DonationRules.Aggregate(new[] { D("2025-12-20", 6000m), D("2026-01-05", 6000m) }, 500m, 11000m);
            Assert.All(r, x => Assert.False(x.IsReportable));
            Assert.All(r, x => Assert.Equal(6000m, x.YearTotal));
        }

        [Fact]
        public void BR04_later_donation_after_crossing_is_reportable_and_small_ones_ignored()
        {
            var small = D("2026-03-01", 400m);
            var r = DonationRules.Aggregate(new[] { D("2026-01-10", 12000m), small, D("2026-06-01", 600m) }, 500m, 11000m);
            Assert.False(r.Single(x => x.Id == small.Id).IsReportable);
            Assert.Equal(2, r.Count(x => x.IsReportable));
            Assert.Equal(12600m, r.First().YearTotal);
        }

        [Fact]
        public void BR03_accounting_units_use_lower_threshold()
        {
            Assert.Equal(2200m, DonationRules.ThresholdFor(Opt.EntityType.AccountingUnit, 11000m, 2200m));
            Assert.Equal(11000m, DonationRules.ThresholdFor(Opt.EntityType.RegisteredParty, 11000m, 2200m));
        }
    }

    public class ReturnRuleTests
    {
        [Fact]
        public void BR13_declaration_required() => Assert.Contains(ReturnRules.ValidateSubmission(false, false, 1), e => e.Contains("BR-13"));

        [Fact]
        public void BR14_nil_return_with_transactions_rejected() => Assert.Contains(ReturnRules.ValidateSubmission(true, true, 1), e => e.Contains("BR-14"));

        [Fact]
        public void Valid_submission_has_no_errors()
        {
            Assert.Empty(ReturnRules.ValidateSubmission(true, false, 3));
            Assert.Empty(ReturnRules.ValidateSubmission(true, true, 0));
        }

        [Fact]
        public void Empty_non_nil_return_rejected() => Assert.Single(ReturnRules.ValidateSubmission(true, false, 0));

        [Fact]
        public void BR08_due_date_is_on_time_next_day_is_late()
        {
            var due = new DateTime(2026, 7, 30);
            Assert.False(ReturnRules.IsLate(due, due));
            Assert.True(ReturnRules.IsLate(due.AddDays(1), due));
            Assert.False(ReturnRules.IsLate(due, null));
        }

        [Theory]
        [InlineData(250000.00, 90)]
        [InlineData(250000.01, 180)]
        public void BR09_spending_deadline(decimal total, int days)
        {
            var polling = new DateTime(2026, 5, 7);
            Assert.Equal(polling.AddDays(days), ReturnRules.SpendingDueDate(polling, total, 250000m, 90, 180));
        }

        [Fact]
        public void Quarterly_due_date() => Assert.Equal(new DateTime(2026, 7, 30), ReturnRules.QuarterlyDueDate(new DateTime(2026, 6, 30), 30));
    }

    public class LockRuleTests
    {
        [Fact]
        public void Only_draft_is_editable()
        {
            Assert.True(LockRules.IsEditable(Opt.ReturnStatus.Draft));
            Assert.True(LockRules.IsEditable(null));
            Assert.False(LockRules.IsEditable(Opt.ReturnStatus.Submitted));
            Assert.False(LockRules.IsEditable(Opt.ReturnStatus.Accepted));
        }

        [Fact]
        public void BR12_user_fields_blocked_system_fields_allowed()
        {
            var blocked = LockRules.BlockedChanges(new[] { "cfr_donationid", "cfr_value", "cfr_isreportable", "modifiedon" }, LockRules.TransactionFieldsAfterSubmit, "cfr_donationid");
            Assert.Equal(new[] { "cfr_value" }, blocked);
        }

        [Fact]
        public void Staff_can_change_return_status_after_submit()
        {
            Assert.Empty(LockRules.BlockedChanges(new[] { "cfr_returnstatus", "cfr_returnid" }, LockRules.ReturnFieldsAfterSubmit, "cfr_returnid"));
            Assert.Single(LockRules.BlockedChanges(new[] { "cfr_nilreturn" }, LockRules.ReturnFieldsAfterSubmit, "cfr_returnid"));
        }
    }

    public class SpendAndSanctionRuleTests
    {
        [Theory]
        [InlineData(44999.99, SpendStatus.Ok)]
        [InlineData(45000.00, SpendStatus.Warning)]
        [InlineData(50000.00, SpendStatus.Warning)]
        [InlineData(50000.01, SpendStatus.Breach)]
        public void BR10_spending_limit(decimal total, SpendStatus expected) => Assert.Equal(expected, SpendRules.Evaluate(total, 50000m, 90m));

        [Fact]
        public void No_limit_means_ok() => Assert.Equal(SpendStatus.Ok, SpendRules.Evaluate(1000000m, null, 90m));

        [Theory]
        [InlineData(1000.00, false)]
        [InlineData(1000.01, true)]
        public void BR16_approval_threshold(decimal amount, bool expected) => Assert.Equal(expected, SanctionRules.RequiresApproval(amount, 1000m));
    }

    public class PermissibilityRuleTests
    {
        [Fact]
        public void BR05_registered_individual_is_permissible() =>
            Assert.Equal(Opt.Permissibility.Permissible, PermissibilityRules.Evaluate(Opt.DonorType.Individual, new List<int> { Opt.RegisterStatus.Active }).Result);

        [Fact]
        public void BR05_unregistered_individual_is_impermissible() =>
            Assert.Equal(Opt.Permissibility.Impermissible, PermissibilityRules.Evaluate(Opt.DonorType.Individual, new List<int>()).Result);

        [Fact]
        public void BR06_dissolved_company_is_impermissible() =>
            Assert.Equal(Opt.Permissibility.Impermissible, PermissibilityRules.Evaluate(Opt.DonorType.Company, new List<int> { Opt.RegisterStatus.Dissolved }).Result);

        [Fact]
        public void Other_donor_types_need_manual_review() =>
            Assert.Equal(Opt.Permissibility.NeedsManualReview, PermissibilityRules.Evaluate(Opt.DonorType.TradeUnion, null).Result);
    }

    /// <summary>Guards against the C# constants drifting from the schema the engine deploys.</summary>
    public class SchemaConsistencyTests
    {
        private static string RepoRoot()
        {
            var dir = new DirectoryInfo(AppContext.BaseDirectory);
            while (dir != null && !File.Exists(Path.Combine(dir.FullName, "schema", "cfh-schema.json"))) dir = dir.Parent;
            return dir?.FullName ?? throw new InvalidOperationException("repo root not found");
        }

        private static int OptionValue(string choice, string label)
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(RepoRoot(), "schema", "cfh-schema.json")));
            var prefix = doc.RootElement.GetProperty("publisher").GetProperty("optionvalueprefix").GetInt32();
            var ch = doc.RootElement.GetProperty("choices").EnumerateArray().First(c => c.GetProperty("name").GetString() == choice);
            var index = ch.GetProperty("options").EnumerateArray().Select(o => o.GetString()).ToList().IndexOf(label);
            Assert.True(index >= 0, label + " not in " + choice);
            return prefix * 10000 + index;
        }

        [Fact]
        public void Option_constants_match_schema()
        {
            Assert.Equal(OptionValue("cfr_returnstatus", "Draft"), Opt.ReturnStatus.Draft);
            Assert.Equal(OptionValue("cfr_returnstatus", "Submitted"), Opt.ReturnStatus.Submitted);
            Assert.Equal(OptionValue("cfr_returnstatus", "Superseded"), Opt.ReturnStatus.Superseded);
            Assert.Equal(OptionValue("cfr_returntype", "Spending Return"), Opt.ReturnType.SpendingReturn);
            Assert.Equal(OptionValue("cfr_entitytype", "Accounting Unit"), Opt.EntityType.AccountingUnit);
            Assert.Equal(OptionValue("cfr_donortype", "Individual"), Opt.DonorType.Individual);
            Assert.Equal(OptionValue("cfr_donortype", "Company"), Opt.DonorType.Company);
            Assert.Equal(OptionValue("cfr_donortype", "Trade Union"), Opt.DonorType.TradeUnion);
            Assert.Equal(OptionValue("cfr_permissibilityresult", "Overridden"), Opt.Permissibility.Overridden);
            Assert.Equal(OptionValue("cfr_permissibilityresult", "Needs Manual Review"), Opt.Permissibility.NeedsManualReview);
            Assert.Equal(OptionValue("cfr_casecategory", "Return Review"), Opt.CaseCategory.ReturnReview);
            Assert.Equal(OptionValue("cfr_casecategory", "Impermissible Donation"), Opt.CaseCategory.ImpermissibleDonation);
            Assert.Equal(OptionValue("cfr_casecategory", "Spending Over Limit"), Opt.CaseCategory.SpendingOverLimit);
            Assert.Equal(OptionValue("cfr_sanctionstatus", "Issued"), Opt.SanctionStatus.Issued);
            Assert.Equal(OptionValue("cfr_registertype", "Company Register"), Opt.RegisterType.Company);
            Assert.Equal(OptionValue("cfr_registerstatus", "Dissolved"), Opt.RegisterStatus.Dissolved);
            Assert.Equal(OptionValue("cfr_checksource", "Manual"), Opt.CheckSource.Manual);
        }

        [Fact]
        public void Rule_defaults_match_engine_seed()
        {
            Assert.Equal(500m, RuleKeys.Default(RuleKeys.MinDonationValue));
            Assert.Equal(11000m, RuleKeys.Default(RuleKeys.CentralReportingThreshold));
            Assert.Equal(1000m, RuleKeys.Default(RuleKeys.SanctionApprovalThreshold));
        }

        [Fact]
        public void Registration_manifest_token_matches_built_assembly()
        {
            var root = RepoRoot();
            var dll = Directory.GetFiles(Path.Combine(root, "plugins", "Cfh.Plugins", "bin"), "Cfh.Plugins.dll", SearchOption.AllDirectories).FirstOrDefault();
            if (dll == null) return; // plugin project not built in this run
            var token = string.Concat(AssemblyName.GetAssemblyName(dll).GetPublicKeyToken().Select(b => b.ToString("x2")));
            using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(root, "plugins", "registration.json")));
            Assert.Equal(doc.RootElement.GetProperty("assembly").GetProperty("publicKeyToken").GetString(), token);
        }
    }
}

using System.Collections.Generic;

namespace Cfh.Rules
{
    /// <summary>Keys of cfr_ruleconfiguration rows, with fallbacks used when no row is active.</summary>
    public static class RuleKeys
    {
        public const string MinDonationValue = "MIN_DONATION_VALUE";
        public const string CentralReportingThreshold = "CENTRAL_REPORTING_THRESHOLD";
        public const string AccountingUnitReportingThreshold = "AU_REPORTING_THRESHOLD";
        public const string ImpermissibleReturnDays = "IMPERMISSIBLE_RETURN_DAYS";
        public const string QuarterlyDueDays = "QUARTERLY_DUE_DAYS";
        public const string SpendReturnDaysLow = "SPEND_RETURN_DAYS_LOW";
        public const string SpendReturnDaysHigh = "SPEND_RETURN_DAYS_HIGH";
        public const string SpendReturnHighThreshold = "SPEND_RETURN_HIGH_THRESHOLD";
        public const string SpendWarningPercent = "SPEND_WARNING_PERCENT";
        public const string SanctionApprovalThreshold = "SANCTION_APPROVAL_THRESHOLD";
        public const string SanctionPaymentDays = "SANCTION_PAYMENT_DAYS";

        private static readonly Dictionary<string, decimal> Defaults = new Dictionary<string, decimal>
        {
            { MinDonationValue, 500m },
            { CentralReportingThreshold, 11000m },
            { AccountingUnitReportingThreshold, 2200m },
            { ImpermissibleReturnDays, 30m },
            { QuarterlyDueDays, 30m },
            { SpendReturnDaysLow, 90m },
            { SpendReturnDaysHigh, 180m },
            { SpendReturnHighThreshold, 250000m },
            { SpendWarningPercent, 90m },
            { SanctionApprovalThreshold, 1000m },
            { SanctionPaymentDays, 28m },
        };

        public static decimal Default(string key)
        {
            decimal v;
            return Defaults.TryGetValue(key, out v) ? v : 0m;
        }
    }
}

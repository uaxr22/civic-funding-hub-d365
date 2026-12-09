namespace Cfh.Rules
{
    public enum SpendStatus
    {
        Ok,
        Warning,
        Breach,
    }

    public static class SpendRules
    {
        /// <summary>BR-10: warn at the warning percentage of the limit; breach above 100%.</summary>
        public static SpendStatus Evaluate(decimal total, decimal? limit, decimal warningPercent)
        {
            if (!limit.HasValue || limit.Value <= 0) return SpendStatus.Ok;
            if (total > limit.Value) return SpendStatus.Breach;
            if (total >= limit.Value * warningPercent / 100m) return SpendStatus.Warning;
            return SpendStatus.Ok;
        }
    }
}

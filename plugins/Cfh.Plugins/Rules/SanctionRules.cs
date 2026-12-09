using System;

namespace Cfh.Rules
{
    public static class SanctionRules
    {
        /// <summary>BR-16: sanctions above the threshold need a manager's approval.</summary>
        public static bool RequiresApproval(decimal amount, decimal threshold)
        {
            return amount > threshold;
        }

        public static DateTime PaymentDueDate(DateTime issued, int days)
        {
            return issued.Date.AddDays(days);
        }
    }
}

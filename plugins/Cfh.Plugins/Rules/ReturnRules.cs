using System;
using System.Collections.Generic;

namespace Cfh.Rules
{
    public static class ReturnRules
    {
        public static IList<string> ValidateSubmission(bool declarationAccepted, bool isNilReturn, int transactionCount)
        {
            var errors = new List<string>();
            if (!declarationAccepted)
                errors.Add("You must accept the declaration before submitting (BR-13).");
            if (isNilReturn && transactionCount > 0)
                errors.Add("A nil return cannot contain transactions. Remove them or untick Nil Return (BR-14).");
            if (!isNilReturn && transactionCount == 0)
                errors.Add("Add at least one transaction, or mark the return as a nil return.");
            return errors;
        }

        /// <summary>BR-08: submitting on the due date is on time; one day later is late.</summary>
        public static bool IsLate(DateTime submitted, DateTime? due)
        {
            return due.HasValue && submitted.Date > due.Value.Date;
        }

        public static DateTime QuarterlyDueDate(DateTime periodEnd, int days)
        {
            return periodEnd.Date.AddDays(days);
        }

        /// <summary>BR-09: totals above the high threshold get the longer deadline; exactly at it uses the shorter one.</summary>
        public static DateTime SpendingDueDate(DateTime pollingDate, decimal totalSpend, decimal highThreshold, int lowDays, int highDays)
        {
            return pollingDate.Date.AddDays(totalSpend > highThreshold ? highDays : lowDays);
        }
    }
}

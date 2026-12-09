using System;
using System.Collections.Generic;
using System.Linq;

namespace Cfh.Rules
{
    public sealed class DonationLine
    {
        public Guid Id { get; set; }
        public DateTime ReceivedDate { get; set; }
        public decimal Value { get; set; }
    }

    public sealed class AggregationResult
    {
        public Guid Id { get; set; }
        public bool IsRelevant { get; set; }
        public bool IsReportable { get; set; }
        public decimal YearTotal { get; set; }
    }

    public static class DonationRules
    {
        /// <summary>BR-01: a donation is relevant only above the minimum value.</summary>
        public static bool IsRelevant(decimal value, decimal minimum)
        {
            return value > minimum;
        }

        /// <summary>BR-02 / BR-03: accounting units use the lower threshold.</summary>
        public static decimal ThresholdFor(int? entityType, decimal centralThreshold, decimal accountingUnitThreshold)
        {
            return entityType == Opt.EntityType.AccountingUnit ? accountingUnitThreshold : centralThreshold;
        }

        /// <summary>
        /// BR-02 to BR-04: relevant donations from one donor to one entity are added up per calendar year.
        /// Once the year total exceeds the threshold, every relevant donation in that year is reportable.
        /// </summary>
        public static IList<AggregationResult> Aggregate(IEnumerable<DonationLine> lines, decimal minimum, decimal threshold)
        {
            var results = new List<AggregationResult>();
            foreach (var year in lines.GroupBy(l => l.ReceivedDate.Year))
            {
                var total = year.Where(l => IsRelevant(l.Value, minimum)).Sum(l => l.Value);
                foreach (var l in year)
                {
                    var relevant = IsRelevant(l.Value, minimum);
                    results.Add(new AggregationResult
                    {
                        Id = l.Id,
                        IsRelevant = relevant,
                        IsReportable = relevant && total > threshold,
                        YearTotal = total,
                    });
                }
            }
            return results;
        }
    }
}

using System;
using System.Collections.Generic;
using System.Linq;
using Cfh.Rules;
using Microsoft.Xrm.Sdk;
using Microsoft.Xrm.Sdk.Query;

namespace Cfh.Plugins
{
    /// <summary>Reads cfr_ruleconfiguration with effective dates, falling back to RuleKeys defaults.</summary>
    public sealed class RuleConfig
    {
        private readonly IOrganizationService _service;
        private readonly Dictionary<string, decimal> _cache = new Dictionary<string, decimal>();

        public RuleConfig(IOrganizationService service)
        {
            _service = service;
        }

        public decimal Get(string key, DateTime asOf)
        {
            var cacheKey = key + "|" + asOf.ToString("yyyy-MM-dd");
            decimal cached;
            if (_cache.TryGetValue(cacheKey, out cached)) return cached;

            var q = new QueryExpression("cfr_ruleconfiguration") { ColumnSet = new ColumnSet("cfr_value"), TopCount = 1 };
            q.Criteria.AddCondition("cfr_name", ConditionOperator.Equal, key);
            q.Criteria.AddCondition("statecode", ConditionOperator.Equal, 0);
            q.Criteria.AddCondition("cfr_effectivefrom", ConditionOperator.OnOrBefore, asOf.Date);
            var to = new FilterExpression(LogicalOperator.Or);
            to.AddCondition("cfr_effectiveto", ConditionOperator.Null);
            to.AddCondition("cfr_effectiveto", ConditionOperator.OnOrAfter, asOf.Date);
            q.Criteria.AddFilter(to);
            q.AddOrder("cfr_effectivefrom", OrderType.Descending);

            var row = _service.RetrieveMultiple(q).Entities.FirstOrDefault();
            var value = row != null && row.Contains("cfr_value") ? row.GetAttributeValue<decimal>("cfr_value") : RuleKeys.Default(key);
            _cache[cacheKey] = value;
            return value;
        }

        public decimal Get(string key)
        {
            return Get(key, DateTime.UtcNow.Date);
        }
    }

    public static class Cases
    {
        public static Guid Open(IOrganizationService service, string title, int category, EntityReference account, EntityReference returnRef, EntityReference donationRef, string description)
        {
            var incident = new Entity("incident");
            incident["title"] = title.Length > 200 ? title.Substring(0, 200) : title;
            incident["customerid"] = account;
            incident["cfr_casecategory"] = new OptionSetValue(category);
            incident["description"] = description;
            if (returnRef != null) incident["cfr_returnid"] = returnRef;
            if (donationRef != null) incident["cfr_donationid"] = donationRef;
            return service.Create(incident);
        }

        public static bool HasOpenCase(IOrganizationService service, int category, string lookup, Guid id)
        {
            var q = new QueryExpression("incident") { ColumnSet = new ColumnSet(false), TopCount = 1 };
            q.Criteria.AddCondition("cfr_casecategory", ConditionOperator.Equal, category);
            q.Criteria.AddCondition(lookup, ConditionOperator.Equal, id);
            q.Criteria.AddCondition("statecode", ConditionOperator.Equal, 0);
            return service.RetrieveMultiple(q).Entities.Count > 0;
        }
    }

    public static class Ext
    {
        public static int? Option(this Entity e, string attribute)
        {
            var o = e.GetAttributeValue<OptionSetValue>(attribute);
            return o == null ? (int?)null : o.Value;
        }

        public static decimal MoneyValue(this Entity e, string attribute)
        {
            var m = e.GetAttributeValue<Money>(attribute);
            return m == null ? 0m : m.Value;
        }

        public static string Money(decimal value)
        {
            return "£" + value.ToString("N2");
        }
    }
}

using System;
using Microsoft.Xrm.Sdk;

namespace Cfh.Plugins
{
    public abstract class PluginBase : IPlugin
    {
        public void Execute(IServiceProvider serviceProvider)
        {
            var context = (IPluginExecutionContext)serviceProvider.GetService(typeof(IPluginExecutionContext));
            var factory = (IOrganizationServiceFactory)serviceProvider.GetService(typeof(IOrganizationServiceFactory));
            var trace = (ITracingService)serviceProvider.GetService(typeof(ITracingService));
            var local = new LocalContext(context, factory.CreateOrganizationService(context.UserId), factory.CreateOrganizationService(null), trace);
            try
            {
                trace.Trace("{0}: {1} {2} stage {3} depth {4}", GetType().Name, context.MessageName, context.PrimaryEntityName, context.Stage, context.Depth);
                Run(local);
            }
            catch (InvalidPluginExecutionException)
            {
                throw;
            }
            catch (Exception ex)
            {
                trace.Trace(ex.ToString());
                throw new InvalidPluginExecutionException(GetType().Name + ": " + ex.Message, ex);
            }
        }

        protected abstract void Run(LocalContext c);
    }

    public sealed class LocalContext
    {
        public LocalContext(IPluginExecutionContext context, IOrganizationService service, IOrganizationService system, ITracingService trace)
        {
            Context = context;
            Service = service;
            System = system;
            Trace = trace;
            Rules = new RuleConfig(system);
        }

        public IPluginExecutionContext Context { get; private set; }
        public IOrganizationService Service { get; private set; }
        public IOrganizationService System { get; private set; }
        public ITracingService Trace { get; private set; }
        public RuleConfig Rules { get; private set; }

        public string Message { get { return Context.MessageName; } }
        public int Stage { get { return Context.Stage; } }
        public bool IsCreate { get { return Message == "Create"; } }
        public bool IsUpdate { get { return Message == "Update"; } }
        public bool IsDelete { get { return Message == "Delete"; } }

        public Entity Target
        {
            get { return Context.InputParameters.Contains("Target") ? Context.InputParameters["Target"] as Entity : null; }
        }

        public Entity PreImage
        {
            get { return Context.PreEntityImages.Contains("PreImage") ? Context.PreEntityImages["PreImage"] : null; }
        }

        public Guid PrimaryId { get { return Context.PrimaryEntityId; } }

        /// <summary>Value from Target if present, otherwise from the pre-image.</summary>
        public T Get<T>(string attribute)
        {
            var target = Target;
            if (target != null && target.Contains(attribute)) return target.GetAttributeValue<T>(attribute);
            var pre = PreImage;
            if (pre != null && pre.Contains(attribute)) return pre.GetAttributeValue<T>(attribute);
            return default(T);
        }

        public T Pre<T>(string attribute)
        {
            var pre = PreImage;
            return pre != null && pre.Contains(attribute) ? pre.GetAttributeValue<T>(attribute) : default(T);
        }

        public bool Changes(string attribute)
        {
            return Target != null && Target.Contains(attribute);
        }
    }
}

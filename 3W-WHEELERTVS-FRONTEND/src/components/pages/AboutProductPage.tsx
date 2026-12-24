import React, { useEffect, useRef } from "react";
import "./AboutProductPage.css";
import { Link } from "react-router-dom";
import {
  Eye,
  ShieldCheck,
  Smartphone,
  BarChart3,
  Mail,
  CheckCircle2,
  ArrowRight,
  Lock,
  Layers,
  Truck,
  FileSpreadsheet,
  Clock,
} from "lucide-react";

const CAPABILITIES = [
  {
    icon: Smartphone,
    title: "Floor Inspection (Web & Mobile)",
    desc: "Capture chassis/VIN inspections with dynamic checklists, zone-wise defect tagging, evidence photos, and offline-first mobile queueing.",
    accent: "bg-blue-50 text-blue-700 border-blue-200",
  },
  {
    icon: Layers,
    title: "Multi-Tenant Plant & Supplier Sharing",
    desc: "Strict separation between owning plant and partner reviewers via organization, global, or chassis-level granular assignments.",
    accent: "bg-indigo-50 text-indigo-700 border-indigo-200",
  },
  {
    icon: ShieldCheck,
    title: "BIW & TVS Review Governance",
    desc: "Maker-checker anti-tamper rules ensure only authorized partner reviewers evaluate dispatched units, excluding active rework.",
    accent: "bg-emerald-50 text-emerald-700 border-emerald-200",
  },
  {
    icon: Truck,
    title: "Dispatch Immutability & Gating",
    desc: "Units under active rework or rejection cannot be dispatched until defects are resolved and verified as Rework Accepted.",
    accent: "bg-amber-50 text-amber-700 border-amber-200",
  },
  {
    icon: BarChart3,
    title: "Live Quality & Performance Analytics",
    desc: "Real-time pass rates, Pareto defect trackers, inspector productivity, month-wise heatmaps, and full-history Excel exports with evidence.",
    accent: "bg-purple-50 text-purple-700 border-purple-200",
  },
  {
    icon: Mail,
    title: "Automated Daily & Monthly Reporting",
    desc: "Scheduled server-side dispatch delivering Daily Reports, Defect Trackers (.xlsx & .pptx), Attendance, and Performance summaries.",
    accent: "bg-teal-50 text-teal-700 border-teal-200",
  },
];

const FEATURE_GROUPS = [
  {
    icon: Layers, number: "01", title: "Forms & inspections", description: "Build the right checks for every stage of production.",
    features: ["Create, edit and preview inspection forms", "Organize questions into sections with weightages", "Capture chassis or VIN details and defect categories", "Attach inspection photos and evidence", "Inspect from the web or Expo mobile app", "Queue mobile images offline for synchronization", "Create and manage follow-up forms"],
  },
  {
    icon: ShieldCheck, number: "02", title: "Plants, partners & access", description: "Give each team access to the work that belongs to them.",
    features: ["Manage organizations and tenant-specific forms", "Share global forms or with selected partner tenants", "Assign partners to individual chassis units", "Protect form editing for the owning plant", "Manage users, roles and permissions", "Provide guest analytics access and form invitations", "Track user activity and administrative actions"],
  },
  {
    icon: CheckCircle2, number: "03", title: "Quality & review", description: "Follow each chassis through a controlled quality journey.",
    features: ["Track pending, Direct OK and rework states", "Record and resolve defects through rework cycles", "Gate dispatch until inspection requirements are met", "Keep dispatch under plant ownership", "Capture BIW and TVS or chat reviews", "Separate plant dispatch from partner review", "Exclude active rework from review accountability"],
  },
  {
    icon: FileSpreadsheet, number: "04", title: "Responses & Excel", description: "Bring historical records and everyday work into one view.",
    features: ["Import inspection responses from Excel in batches", "View upload history and open a specific batch", "Search, filter and inspect response records", "Select responses for bulk actions and export", "Edit responses and review inspection details", "Export complete matching datasets to Excel", "Filter analytics and exports by date range"],
  },
  {
    icon: BarChart3, number: "05", title: "Analytics & reporting", description: "Turn inspection activity into useful quality information.",
    features: ["Explore form and response analytics", "Monitor quality performance and defect trends", "Review defect Pareto and month-wise views", "See inspector productivity and attendance analytics", "Generate daily and monthly reports", "Export Excel and PowerPoint reporting", "Receive live updates and scheduled notifications"],
  },
  {
    icon: Clock, number: "06", title: "People & operations", description: "Support teams working across shifts and locations.",
    features: ["Manage shifts and inspector attendance", "View attendance dashboards and analytics", "Manage leave and permission requests", "Connect inspectors and administrators through chat", "Monitor internal tracking and activity logs", "Manage tenants and trial access"],
  },
];

const WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Floor Inspection",
    detail: "Inspector submits checklist via mobile app, web form, or bulk Excel import.",
  },
  {
    step: "02",
    title: "Dynamic Status",
    detail: "Zero defects resolve to Direct Ok; defects route to Rework until cleared.",
  },
  {
    step: "03",
    title: "Dispatch Gate",
    detail: "Owning plant dispatches approved units (Direct Ok / Rework Accepted).",
  },
  {
    step: "04",
    title: "BIW & TVS Review",
    detail: "Assigned partner reviewers audit dispatched units and feed live analytics.",
  },
];

export default function AboutProductPage() {
  const pageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const page = pageRef.current;
    if (!page || !("IntersectionObserver" in window) || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.1 });
    page.querySelectorAll(".reveal").forEach((element) => observer.observe(element));
    page.classList.add("motion-ready");
    return () => observer.disconnect();
  }, []);

  const scrollToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  };

  return (
    <div ref={pageRef} className="product-page min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Navbar */}
      <header className="sticky top-0 z-30 bg-white/90 backdrop-blur border-b border-slate-200">
        <div className="w-full max-w-[1600px] mx-auto px-5 sm:px-8 lg:px-12 xl:px-16 h-16 flex items-center justify-between">
          <Link to="/" className="flex items-center gap-3" aria-label="Focus 3rd Eye home">
            <img src="/focus-logo.png" alt="Focus Engineering" className="h-10 w-14 object-contain" />
            <span className="h-8 w-px bg-slate-200" aria-hidden="true" />
            <div>
              <span className="font-bold text-base tracking-tight text-slate-900 block leading-none">Focus 3rd Eye</span>
              <span className="text-[11px] font-medium text-slate-500">Quality &amp; Assembly Intelligence</span>
            </div>
          </Link>
          <div className="flex items-center gap-3">
            <button type="button"
              onClick={() => scrollToSection("capabilities")}
              className="hidden sm:inline-block text-sm font-medium text-slate-600 hover:text-slate-900 px-2 py-1"
            >
              Capabilities
            </button>
            <button type="button"
              onClick={() => scrollToSection("features")}
              className="hidden md:inline-block text-sm font-medium text-slate-600 hover:text-slate-900 px-2 py-1"
            >
              All Features
            </button>
            <button type="button"
              onClick={() => scrollToSection("workflow")}
              className="hidden sm:inline-block text-sm font-medium text-slate-600 hover:text-slate-900 px-2 py-1"
            >
              Workflow
            </button>
            <Link
              to="/login"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1e3a8a] hover:bg-[#1e40af] text-white text-sm font-semibold shadow-sm transition-colors"
            >
              Sign In
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden bg-[#0c1732] text-white">
        <div className="absolute inset-0 bg-gradient-to-br from-[#101d3b] via-[#142c5c] to-[#1746a2]" />
        <div className="hero-orb absolute -top-32 right-0 h-96 w-96 rounded-full bg-cyan-400/10 blur-3xl" />
        <div className="hero-grid absolute inset-0" aria-hidden="true" />
        <div className="relative w-full max-w-[1600px] mx-auto px-5 sm:px-8 lg:px-12 xl:px-16 py-16 sm:py-24 grid lg:grid-cols-2 gap-12 lg:gap-16 items-center">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-cyan-300/10 border border-cyan-200/20 text-xs font-semibold text-cyan-100 mb-6">
              <span className="h-2 w-2 rounded-full bg-cyan-300 motion-safe:animate-pulse" />
              MANUFACTURING QUALITY, CONNECTED
            </div>
            <h1 className="text-4xl sm:text-5xl xl:text-6xl font-bold tracking-tight leading-[1.08] !text-white">
              Every detail matters. <span className="text-cyan-300">See the whole picture.</span>
            </h1>
            <p className="mt-6 text-base sm:text-lg text-blue-100 leading-relaxed max-w-xl">
              Focus 3rd Eye brings inspections, rework, dispatch and partner reviews together in one connected workspace, from the factory floor to the final quality check.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Link to="/login" className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-white text-[#17367b] hover:bg-cyan-50 font-bold text-sm shadow-lg transition-colors">
                Access Portal <ArrowRight className="w-4 h-4" />
              </Link>
              <button type="button" onClick={() => scrollToSection("workflow")} className="inline-flex items-center gap-2 px-5 py-3.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white font-semibold text-sm transition-colors">
                Explore the workflow <ArrowRight className="w-4 h-4" />
              </button>
            </div>
            <div className="mt-10 flex flex-wrap gap-x-6 gap-y-3 text-xs font-medium text-blue-100/80">
              <span className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-cyan-300" /> Chassis-level traceability</span>
              <span className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-cyan-300" /> Connected plant &amp; partners</span>
            </div>
          </div>

          <div className="relative hero-float" aria-label="Illustration of the inspection quality journey">
            <div className="absolute -inset-4 rounded-[2rem] bg-cyan-400/10 blur-2xl" />
            <div className="relative rounded-3xl border border-white/20 bg-white/[0.08] p-4 sm:p-6 shadow-2xl backdrop-blur-sm">
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <div><p className="text-xs uppercase tracking-[0.2em] text-cyan-200">A connected workflow</p><p className="mt-1 font-semibold text-white">From inspection to insight</p></div>
                <div className="rounded-xl bg-cyan-300/15 p-2.5 text-cyan-200"><Eye className="w-5 h-5" /></div>
              </div>
              <div className="mt-5 grid grid-cols-2 gap-3">
                {[
                  { icon: Smartphone, label: "01 / CAPTURE", title: "Inspect", text: "Record checks & evidence" },
                  { icon: Layers, label: "02 / RESOLVE", title: "Rework", text: "Track defects to closure" },
                  { icon: Truck, label: "03 / RELEASE", title: "Dispatch", text: "Gate approved units" },
                  { icon: ShieldCheck, label: "04 / VERIFY", title: "Review", text: "Connect quality partners" },
                ].map((item) => {
                  const Icon = item.icon;
                  return <div key={item.label} className="rounded-2xl border border-white/10 bg-[#0d2046]/70 p-4 transition-transform duration-300 hover:-translate-y-1">
                    <Icon className="w-5 h-5 text-cyan-300" />
                    <p className="mt-4 text-[10px] tracking-widest font-bold text-blue-200/70">{item.label}</p>
                    <p className="mt-1 font-semibold text-white">{item.title}</p>
                    <p className="mt-1 text-xs text-blue-100/75">{item.text}</p>
                  </div>;
                })}
              </div>
              <div className="mt-4 flex items-center gap-3 rounded-xl bg-cyan-300/10 border border-cyan-200/10 px-4 py-3">
                <BarChart3 className="h-5 w-5 shrink-0 text-cyan-300" />
                <p className="text-xs leading-relaxed text-blue-100"><strong className="text-white">One clear view.</strong> Quality data and reporting across the journey.</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Capabilities */}
      <section id="capabilities" className="scroll-mt-20 w-full max-w-[1600px] mx-auto px-5 sm:px-8 lg:px-12 xl:px-16 py-14 sm:py-16 w-full">
        <div className="reveal max-w-2xl mb-10">
          <p className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-cyan-700">Built for the factory floor</p>
          <h2 className="text-2xl sm:text-3xl font-bold text-slate-900">
            Built for High-Volume Plant Operations
          </h2>
          <p className="mt-2 text-slate-600 text-sm sm:text-base">
            Every inspection, rework cycle, review, and dispatch event is tracked with strict
            role-based accountability.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {CAPABILITIES.map((cap) => {
            const Icon = cap.icon;
            return (
              <div
                key={cap.title}
                className="reveal bg-white rounded-2xl border border-slate-200 p-6 shadow-sm hover:shadow-lg hover:border-cyan-200 hover:-translate-y-1 transition-all duration-300"
              >
                <div
                  className={`w-10 h-10 rounded-xl border flex items-center justify-center mb-4 ${cap.accent}`}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <h3 className="font-bold text-base text-slate-900">{cap.title}</h3>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">{cap.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      <section id="features" className="scroll-mt-20 bg-[#eef4f8] border-y border-slate-200">
        <div className="w-full max-w-[1600px] mx-auto px-5 sm:px-8 lg:px-12 xl:px-16 py-16 sm:py-24">
          <div className="reveal max-w-3xl mb-12">
            <p className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-cyan-700">Explore the platform</p>
            <h2 className="text-3xl sm:text-4xl font-bold tracking-tight text-slate-900">Everything your quality teams need, connected.</h2>
            <p className="mt-4 text-slate-600 leading-relaxed">From creating an inspection to reviewing results and managing the people behind them, explore the tools that support your operation.</p>
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {FEATURE_GROUPS.map((group) => {
              const Icon = group.icon;
              return <article key={group.number} className="reveal feature-panel rounded-3xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
                <div className="flex items-start gap-4">
                  <div className="shrink-0 rounded-2xl bg-blue-50 p-3 text-blue-700"><Icon className="h-6 w-6" /></div>
                  <div className="flex-1"><p className="text-xs font-bold tracking-[0.18em] text-cyan-700">{group.number} / PLATFORM FEATURE</p><h3 className="mt-2 text-xl font-bold text-slate-900">{group.title}</h3><p className="mt-2 text-sm text-slate-600 leading-relaxed">{group.description}</p></div>
                </div>
                <ul className="mt-6 grid sm:grid-cols-2 gap-x-5 gap-y-3 border-t border-slate-100 pt-6">
                  {group.features.map((feature) => <li key={feature} className="flex items-start gap-2.5 text-sm text-slate-600 leading-relaxed"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-cyan-600" /><span>{feature}</span></li>)}
                </ul>
              </article>;
            })}
          </div>
        </div>
      </section>

      {/* Workflow */}
      <section id="workflow" className="scroll-mt-20 bg-white border-y border-slate-200">
        <div className="w-full max-w-[1600px] mx-auto px-5 sm:px-8 lg:px-12 xl:px-16 py-14">
          <div className="reveal max-w-2xl mb-10">
            <p className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-cyan-700">The quality journey</p>
            <h2 className="text-2xl sm:text-3xl font-bold text-slate-900">
              End-to-End Chassis Lifecycle
            </h2>
            <p className="mt-2 text-slate-600 text-sm sm:text-base">
              Enforced separation between manufacturing dispatch and secondary quality review.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {WORKFLOW_STEPS.map((w) => (
              <div
                key={w.step}
                className="reveal rounded-2xl bg-slate-50 border border-slate-200 p-5"
              >
                <span className="text-xs font-extrabold tracking-wider text-blue-700 bg-blue-100 px-2.5 py-1 rounded-full">
                  STEP {w.step}
                </span>
                <h3 className="mt-3 font-bold text-base text-slate-900">{w.title}</h3>
                <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">{w.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="overflow-hidden bg-[#101e3a] text-white">
        <div className="w-full max-w-[1600px] mx-auto px-5 sm:px-8 lg:px-12 xl:px-16 py-16 sm:py-24 grid lg:grid-cols-2 gap-10 lg:gap-20 items-center">
          <div className="reveal">
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-300">Visibility at every step</p>
            <h2 className="mt-4 text-3xl sm:text-4xl font-bold !text-white tracking-tight">A clearer path from the floor to final review.</h2>
            <p className="mt-5 text-blue-100 leading-relaxed max-w-xl">Keep inspection evidence, chassis history and quality decisions connected. Teams can follow a unit through rework and dispatch, while authorized partners review approved, dispatched units.</p>
            <button type="button" onClick={() => scrollToSection("workflow")} className="mt-7 inline-flex items-center gap-2 text-cyan-300 font-semibold hover:text-white transition-colors">See how it works <ArrowRight className="w-4 h-4" /></button>
          </div>
          <div className="reveal rounded-3xl border border-white/15 bg-white/5 p-6 sm:p-8">
            <p className="text-xs uppercase tracking-[0.2em] font-bold text-cyan-200">One connected record</p>
            <div className="mt-6 space-y-5">
              {[{ icon: Smartphone, title: "Capture on the floor", detail: "Record checks, defects and photo evidence on web or mobile." }, { icon: Truck, title: "Control the hand-off", detail: "Track rework and dispatch approved units from the owning plant." }, { icon: BarChart3, title: "Turn records into insight", detail: "Review quality trends and export the inspection history." }].map((item) => {
                const Icon = item.icon;
                return <div key={item.title} className="flex gap-4"><div className="shrink-0 rounded-xl bg-cyan-300/10 p-3 h-fit text-cyan-300"><Icon className="w-5 h-5" /></div><div><h3 className="font-semibold text-white">{item.title}</h3><p className="mt-1 text-sm text-blue-100/80 leading-relaxed">{item.detail}</p></div></div>;
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Highlights Strip */}
      <section className="w-full max-w-[1600px] mx-auto px-5 sm:px-8 lg:px-12 xl:px-16 py-12 w-full">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="reveal flex items-start gap-3 bg-white p-5 rounded-2xl border border-slate-200">
            <Lock className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
            <div>
              <h4 className="font-bold text-sm text-slate-900">Role-Based Security</h4>
              <p className="text-xs text-slate-600 mt-1">
                JWT authentication with scoped access for Superadmins, Admins, Inspectors, and Guest Auditors.
              </p>
            </div>
          </div>
          <div className="reveal flex items-start gap-3 bg-white p-5 rounded-2xl border border-slate-200">
            <FileSpreadsheet className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div>
              <h4 className="font-bold text-sm text-slate-900">Bulk Excel Import &amp; Export</h4>
              <p className="text-xs text-slate-600 mt-1">
                Batch upload historical sheets with audit history and export full datasets with evidence links.
              </p>
            </div>
          </div>
          <div className="reveal flex items-start gap-3 bg-white p-5 rounded-2xl border border-slate-200">
            <Clock className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <h4 className="font-bold text-sm text-slate-900">Live &amp; Scheduled Alerts</h4>
              <p className="text-xs text-slate-600 mt-1">
                Real-time WebSocket updates and IST-scheduled automated email reports.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="mt-auto bg-slate-900 text-slate-300">
        <div className="w-full max-w-[1600px] mx-auto px-5 sm:px-8 lg:px-12 xl:px-16 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm">
          <div className="flex items-center gap-2">
            <Eye className="w-4 h-4 text-blue-400" />
            <span className="font-semibold text-white">Focus 3rd Eye</span>
            <span className="text-slate-500">• Focus Engineering</span>
          </div>
          <div className="flex items-center gap-5 text-xs">
            <Link to="/login" className="hover:text-white transition-colors">
              Portal Login
            </Link>
            <Link to="/signup" className="hover:text-white transition-colors">
              Sign Up
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

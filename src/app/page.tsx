import type { ReactNode } from "react";
import Link from "next/link";
import {
  Check,
  Clock,
  LineChart,
  MapPin,
  ShieldCheck,
  Sparkles,
  Trophy,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { VideoModal } from "@/components/video-modal";
import { Logo } from "@/components/logo";
import { MarketingHeader } from "@/components/marketing-header";

const features = [
  {
    icon: MapPin,
    title: "Location-based search",
    body: "Find sponsors of clubs near you. Local businesses prefer supporting clubs in their area.",
  },
  {
    icon: Sparkles,
    title: "AI email generation",
    body: "Our AI writes personalised emails that mention their existing community support.",
  },
  {
    icon: ShieldCheck,
    title: "Verified contacts",
    body: "We verify email addresses so your outreach reaches the right person.",
  },
  {
    icon: Trophy,
    title: "Multi-sport support",
    body: "AFL, soccer, baseball, basketball, lacrosse, ice hockey, and 30+ other sports.",
  },
  {
    icon: LineChart,
    title: "Track results",
    body: "See which emails were opened and keep an eye on your sponsorship pipeline.",
  },
  {
    icon: Clock,
    title: "Historical data",
    body: "See sponsors from the current season and the past two years for better targeting.",
  },
];

const plans = [
  {
    name: "Free",
    description: "Perfect to get started",
    price: "$0",
    features: ["5 emails per month", "10 searches per month", "5 contact reveals", "AI email generation"],
    cta: "Get started",
    variant: "outline" as const,
    highlighted: false,
  },
  {
    name: "Starter",
    description: "For active clubs",
    price: "$29",
    features: ["50 emails per month", "50 searches per month", "100 contact reveals", "Email tracking"],
    cta: "Start trial",
    variant: "default" as const,
    highlighted: false,
  },
  {
    name: "Pro",
    description: "Best for serious clubs",
    price: "$79",
    features: ["200 emails per month", "Unlimited searches", "Unlimited contact reveals", "Priority support"],
    cta: "Start trial",
    variant: "default" as const,
    highlighted: true,
  },
  {
    name: "Unlimited",
    description: "For associations",
    price: "$149",
    features: ["Unlimited emails", "Unlimited contact reveals", "API access", "Dedicated support"],
    cta: "Contact sales",
    variant: "outline" as const,
    highlighted: false,
  },
];

function CheckItem({ children }: { children: ReactNode }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      <Check className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
      <span>{children}</span>
    </li>
  );
}

export default function HomePage() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <MarketingHeader />

      <section className="bg-pitch">
        <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-16 sm:px-6 md:py-24 lg:grid-cols-[1.1fr_0.9fr]">
          <div>
            <Badge variant="secondary" className="mb-5">
              For sports clubs in Australia and the US
            </Badge>
            <h1 className="max-w-xl text-4xl leading-[1.08] font-semibold md:text-6xl">
              Find sponsors for your local sports club
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-muted-foreground">
              Discover companies already sponsoring sports clubs in your area. Get their contact
              details and send personalised outreach emails in minutes.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <Button size="lg" asChild>
                <Link href="/signup">Start free trial</Link>
              </Button>
              <Button size="lg" variant="outline" asChild>
                <Link href="#how-it-works">See how it works</Link>
              </Button>
            </div>
            <p className="mt-4 text-sm text-muted-foreground">
              5 free emails included. No credit card required.
            </p>
          </div>

          <div className="rounded-2xl border bg-card p-4 shadow-xl shadow-primary/5 sm:p-6">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  Example search
                </p>
                <p className="mt-1 font-medium">Clubs near Richmond, VIC</p>
              </div>
              <Badge variant="outline">10 km</Badge>
            </div>
            <ul className="mt-5 space-y-3">
              {[
                ["Richmond Football Club", "Football", "1.2 km"],
                ["Melbourne Cricket Club", "Cricket", "2.8 km"],
                ["Hawthorn Netball Club", "Netball", "4.1 km"],
              ].map(([name, sport, distance]) => (
                <li key={name} className="flex items-center justify-between gap-3 rounded-xl bg-muted/70 px-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{name}</p>
                    <p className="text-xs text-muted-foreground">{sport}</p>
                  </div>
                  <span className="shrink-0 text-sm text-muted-foreground">{distance}</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-xs text-muted-foreground">
              Illustrative only. Live search uses Google Places around the address you enter.
            </p>
          </div>
        </div>
        <div className="mx-auto max-w-3xl px-4 pb-8 sm:px-6">
          <VideoModal videoId="Q7NC_Ec5hUA" />
        </div>
      </section>

      <section className="border-y bg-card">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-3 sm:px-6">
          {[
            ["15,000+", "Clubs to search"],
            ["50,000+", "Sponsors in the database"],
            ["$1B+", "Sponsorship budget"],
          ].map(([value, label]) => (
            <div key={label} className="text-center sm:text-left">
              <div className="font-display text-3xl font-semibold text-primary">{value}</div>
              <div className="mt-1 text-sm text-muted-foreground">{label}</div>
            </div>
          ))}
        </div>
      </section>

      <section id="how-it-works" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="max-w-2xl">
          <h2 className="text-3xl font-semibold md:text-4xl">How SponsorMatch works</h2>
          <p className="mt-3 text-lg text-muted-foreground">Three steps to find your next sponsor.</p>
        </div>
        <ol className="mt-12 grid gap-6 md:grid-cols-3">
          {[
            ["01", "Enter your location", "Tell us where your club is based. We'll search sporting clubs within your chosen radius."],
            ["02", "Discover sponsors", "We list sponsors of nearby clubs, with the contact details we can find on their public pages."],
            ["03", "Send outreach", "Use the AI email composer to send a personalised sponsorship inquiry."],
          ].map(([step, title, body]) => (
            <li key={step} className="rounded-2xl border bg-card p-6">
              <span className="font-display text-sm font-semibold text-primary">{step}</span>
              <h3 className="mt-3 text-xl font-semibold">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="border-y bg-muted/40">
        <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="max-w-2xl">
            <h2 className="text-3xl font-semibold md:text-4xl">Everything you need</h2>
            <p className="mt-3 text-lg text-muted-foreground">
              Tools designed for grassroots sports clubs.
            </p>
          </div>
          <div className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {features.map((feature) => {
              const Icon = feature.icon;
              return (
              <Card key={feature.title} className="shadow-none">
                <CardHeader>
                  <Icon className="size-5 text-primary" aria-hidden />
                  <CardTitle className="text-lg">{feature.title}</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm leading-relaxed text-muted-foreground">{feature.body}</p>
                </CardContent>
              </Card>
              );
            })}
          </div>
        </div>
      </section>

      <section id="pricing" className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
        <div className="max-w-2xl">
          <h2 className="text-3xl font-semibold md:text-4xl">Simple, transparent pricing</h2>
          <p className="mt-3 text-lg text-muted-foreground">Start free, upgrade when you need more.</p>
        </div>
        <div className="mt-12 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {plans.map((plan) => (
            <Card
              key={plan.name}
              className={plan.highlighted ? "border-primary shadow-lg shadow-primary/10 ring-2 ring-primary" : "shadow-none"}
            >
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <CardTitle>{plan.name}</CardTitle>
                  {plan.highlighted && <Badge>Popular</Badge>}
                </div>
                <CardDescription>{plan.description}</CardDescription>
                <div className="pt-2">
                  <span className="font-display text-4xl font-semibold">{plan.price}</span>
                  <span className="text-muted-foreground">/month</span>
                </div>
              </CardHeader>
              <CardContent>
                <ul className="space-y-3">
                  {plan.features.map((feature) => (
                    <CheckItem key={feature}>{feature}</CheckItem>
                  ))}
                </ul>
                <Button className="mt-6 w-full" variant={plan.variant} asChild>
                  <Link href="/signup">{plan.cta}</Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
        <p className="mt-8 text-sm text-muted-foreground">
          All prices in AUD. Cancel anytime. 14-day money-back guarantee.
        </p>
      </section>

      <section id="faq" className="border-t bg-muted/40">
        <div className="mx-auto max-w-3xl px-4 py-20 sm:px-6">
          <h2 className="text-3xl font-semibold md:text-4xl">Frequently asked questions</h2>
          <div className="mt-10 space-y-4">
            {[
              [
                "How do you find sponsors?",
                "We search for sports clubs near your location using Google Places, then scan their websites for sponsor pages. We extract company names and sponsorship tiers from their public sponsor listings.",
              ],
              [
                "Which countries are supported?",
                "SponsorMatch supports sports clubs in Australia and the United States. Enter an address in either country and we'll find nearby clubs and their sponsors. Address suggestions are limited to Australia.",
              ],
              [
                "How does the AI email generation work?",
                "Our AI considers your club's details, the sponsor's industry, and which other clubs they already support. It drafts a personalised email that references their existing community involvement.",
              ],
              [
                "Can I use my own email address?",
                "Yes. Emails are sent with your email address as the reply-to, so sponsors can respond directly to you. Replies come straight to your inbox.",
              ],
              [
                "What sports are supported?",
                "We support 30+ sports including AFL, soccer, rugby, cricket, baseball, basketball, American football, lacrosse, ice hockey, tennis, and more. If a club has a website, we can look for their sponsors.",
              ],
            ].map(([question, answer]) => (
              <Card key={question} className="shadow-none">
                <CardHeader>
                  <CardTitle className="text-lg">{question}</CardTitle>
                </CardHeader>
                <CardContent>
                  <p className="text-sm leading-relaxed text-muted-foreground">{answer}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-primary text-primary-foreground">
        <div className="mx-auto max-w-3xl px-4 py-20 text-center sm:px-6">
          <h2 className="text-3xl font-semibold md:text-4xl">Ready to find your next sponsor?</h2>
          <p className="mt-4 text-lg text-primary-foreground/80">
            Join sports clubs using SponsorMatch to research local sponsors.
          </p>
          <Button size="lg" variant="secondary" className="mt-8" asChild>
            <Link href="/signup">Get started free</Link>
          </Button>
          <p className="mt-4 text-sm text-primary-foreground/70">
            No credit card required. 5 free emails included.
          </p>
        </div>
      </section>

      <footer className="border-t bg-card">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 md:grid-cols-4">
          <div>
            <Logo />
            <p className="mt-3 text-sm text-muted-foreground">Helping sports clubs find local sponsors.</p>
          </div>
          <div>
            <h2 className="text-sm font-semibold">Product</h2>
            <ul className="mt-4 space-y-2 text-sm text-muted-foreground">
              <li><Link href="/#how-it-works" className="hover:text-foreground">How it works</Link></li>
              <li><Link href="/#pricing" className="hover:text-foreground">Pricing</Link></li>
              <li><Link href="/login" className="hover:text-foreground">Sign in</Link></li>
            </ul>
          </div>
          <div>
            <h2 className="text-sm font-semibold">Support</h2>
            <ul className="mt-4 space-y-2 text-sm text-muted-foreground">
              <li><Link href="/contact" className="hover:text-foreground">Contact us</Link></li>
              <li><Link href="/#faq" className="hover:text-foreground">FAQ</Link></li>
            </ul>
          </div>
          <div>
            <h2 className="text-sm font-semibold">Legal</h2>
            <ul className="mt-4 space-y-2 text-sm text-muted-foreground">
              <li><Link href="/privacy" className="hover:text-foreground">Privacy policy</Link></li>
              <li><Link href="/terms" className="hover:text-foreground">Terms of service</Link></li>
            </ul>
          </div>
        </div>
        <div className="border-t py-6 text-center text-sm text-muted-foreground">
          &copy; {new Date().getFullYear()} SponsorMatch. All rights reserved.
        </div>
      </footer>
    </div>
  );
}

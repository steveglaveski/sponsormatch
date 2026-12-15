import { getServerSession } from "next-auth";
import Link from "next/link";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { SUBSCRIPTION_LIMITS, type SubscriptionTier } from "@/lib/subscription";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { RecentSearches } from "@/components/recent-searches";

export default async function DashboardPage() {
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    return null;
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      name: true,
      clubName: true,
      clubSport: true,
      subscriptionTier: true,
      emailsSent: true,
      _count: {
        select: {
          searches: true,
          emailOutreach: true,
        },
      },
    },
  });

  if (!user) {
    return null;
  }

  const limits = SUBSCRIPTION_LIMITS[user.subscriptionTier as SubscriptionTier];
  const emailsRemaining =
    limits.emailsPerMonth === -1
      ? "Unlimited"
      : Math.max(0, limits.emailsPerMonth - user.emailsSent);

  const firstName = user.name?.split(" ")[0];

  return (
    <div className="space-y-8">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold">
            {firstName ? `Welcome back, ${firstName}` : "Welcome back"}
          </h1>
          <p className="mt-1.5 text-muted-foreground">
            {user.clubName
              ? `Managing sponsorships for ${user.clubName}`
              : "Add your club details to personalise outreach."}
          </p>
        </div>
        <Button asChild>
          <Link href="/search">Find sponsors</Link>
        </Button>
      </div>

      {!user.clubName && (
        <Card className="border-accent-foreground/15 bg-accent">
          <CardHeader>
            <CardTitle className="text-lg">Complete your profile</CardTitle>
            <CardDescription>
              Club name, sport, and location make the outreach emails specific.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href="/settings">Add club details</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Emails sent</CardDescription>
            <CardTitle className="font-display text-4xl font-semibold">{user.emailsSent}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">{emailsRemaining} remaining this month</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Searches</CardDescription>
            <CardTitle className="font-display text-4xl font-semibold">{user._count.searches}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground">Total sponsor searches</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Plan</CardDescription>
            <CardTitle className="font-display text-4xl font-semibold capitalize">
              {user.subscriptionTier.toLowerCase()}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {user.subscriptionTier === "FREE" ? (
              <Button variant="outline" size="sm" asChild>
                <Link href="/settings/billing">Upgrade</Link>
              </Button>
            ) : (
              <p className="text-sm text-muted-foreground">
                {user._count.emailOutreach} outreach emails on file
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Find sponsors</CardTitle>
            <CardDescription>
              Discover companies sponsoring sports clubs in your area.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href="/search">Start a search</Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Email history</CardTitle>
            <CardDescription>View and track your outreach emails.</CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" asChild>
              <Link href="/email/history">View history</Link>
            </Button>
          </CardContent>
        </Card>
      </div>

      <RecentSearches />
    </div>
  );
}

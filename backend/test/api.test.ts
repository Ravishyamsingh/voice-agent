import { describe, expect, it } from "vitest";
import { createDevTokenSigner } from "../src/auth/dev";
import { bearer, createFixture, jsonRequest, NOW } from "./helpers";

describe("API", () => {
  it("serves a health check", async () => {
    const fixture = await createFixture();
    const response = await fixture.app.request("/health");
    expect(response.status).toBe(200);
    const body = (await response.json()) as { status: string };
    expect(body.status).toBe("ok");
  });

  it("enforces roles and tenant isolation", async () => {
    const fixture = await createFixture();

    const staffAgents = await fixture.app.request("/api/agents", {
      headers: bearer(fixture.tokens.clinicStaff),
    });
    expect(staffAgents.status).toBe(200);
    const staffBody = (await staffAgents.json()) as { items: unknown[] };
    expect(staffBody.items).toHaveLength(1);

    const staffEdit = await jsonRequest(fixture.app, "/api/agents/agt_clinic", {
      method: "PATCH",
      headers: bearer(fixture.tokens.clinicStaff),
      body: JSON.stringify({ greeting: "A new greeting for the clinic." }),
    });
    expect(staffEdit.status).toBe(200);

    const ownerEdit = await jsonRequest(fixture.app, "/api/agents/agt_clinic", {
      method: "PATCH",
      headers: bearer(fixture.tokens.clinicOwner),
      body: JSON.stringify({ greeting: "A new greeting for the clinic." }),
    });
    expect(ownerEdit.status).toBe(200);

    const crossTenant = await fixture.app.request("/api/agents/agt_restaurant", {
      headers: bearer(fixture.tokens.clinicOwner),
    });
    expect(crossTenant.status).toBe(404);

    const tenantAdminOverview = await fixture.app.request("/api/admin/overview", {
      headers: bearer(fixture.tokens.clinicOwner),
    });
    expect(tenantAdminOverview.status).toBe(403);

    const adminOverview = await fixture.app.request("/api/admin/overview", {
      headers: bearer(fixture.tokens.platformAdmin),
    });
    expect(adminOverview.status).toBe(200);
    const adminBody = (await adminOverview.json()) as {
      stats: { tenantCount: number };
      tenants: unknown[];
    };
    expect(adminBody.stats.tenantCount).toBe(2);
  });

  it("requires a token for protected routes", async () => {
    const fixture = await createFixture();
    const response = await fixture.app.request("/api/agents");
    expect(response.status).toBe(401);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe("UNAUTHORIZED");
  });

  it("onboards a new workspace with a default agent", async () => {
    const fixture = await createFixture();
    const before = await fixture.app.request("/api/auth/me", {
      headers: bearer(fixture.tokens.newUser),
    });
    const beforeBody = (await before.json()) as { needsOnboarding: boolean };
    expect(beforeBody.needsOnboarding).toBe(true);

    const created = await jsonRequest(fixture.app, "/api/onboarding", {
      method: "POST",
      headers: bearer(fixture.tokens.newUser),
      body: JSON.stringify({
        businessName: "Riverside Dental",
        vertical: "clinic",
        timezone: "America/Chicago",
      }),
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      profile: { role: string; tenantId: string };
      tenant: { name: string; vertical: string };
    };
    expect(createdBody.profile.role).toBe("user");
    expect(createdBody.tenant.name).toBe("Riverside Dental");
    expect(createdBody.tenant.vertical).toBe("clinic");

    const agents = await fixture.app.request("/api/agents", {
      headers: bearer(fixture.tokens.newUser),
    });
    const agentBody = (await agents.json()) as { items: unknown[] };
    expect(agentBody.items).toHaveLength(1);

    const duplicate = await jsonRequest(fixture.app, "/api/onboarding", {
      method: "POST",
      headers: bearer(fixture.tokens.newUser),
      body: JSON.stringify({
        businessName: "Riverside Dental",
        vertical: "clinic",
        timezone: "America/Chicago",
      }),
    });
    expect(duplicate.status).toBe(409);
  });

  it("bootstraps platform administrators from the allowlist", async () => {
    const fixture = await createFixture();
    const me = await fixture.app.request("/api/auth/me", {
      headers: bearer(fixture.tokens.newAdmin),
    });
    expect(me.status).toBe(200);
    const body = (await me.json()) as {
      isPlatformAdmin: boolean;
      profile: { role: string };
    };
    expect(body.isPlatformAdmin).toBe(true);
    expect(body.profile.role).toBe("platform_admin");

    const overview = await fixture.app.request("/api/admin/overview", {
      headers: bearer(fixture.tokens.newAdmin),
    });
    expect(overview.status).toBe(200);
  });

  it("signs in the env-configured super admin and makes all other accounts regular users", async () => {
    const fixture = await createFixture({
      config: {
        SUPER_ADMIN_EMAIL: "super@example.com",
        SUPER_ADMIN_PASSWORD: "SuperPass#2026",
      },
    });

    // The legacy allowlist is ignored once SUPER_ADMIN_EMAIL is configured,
    // and any stored legacy admin profile is demoted to a regular user.
    const legacyStoredAdmin = await fixture.app.request("/api/auth/me", {
      headers: bearer(fixture.tokens.platformAdmin),
    });
    expect(legacyStoredAdmin.status).toBe(200);
    const legacyStoredBody = (await legacyStoredAdmin.json()) as {
      isPlatformAdmin: boolean;
      profile: { role: string };
    };
    expect(legacyStoredBody.isPlatformAdmin).toBe(false);
    expect(legacyStoredBody.profile.role).toBe("user");
    const legacyOverview = await fixture.app.request("/api/admin/overview", {
      headers: bearer(fixture.tokens.platformAdmin),
    });
    expect(legacyOverview.status).toBe(403);

    const legacyAdmin = await fixture.app.request("/api/auth/me", {
      headers: bearer(fixture.tokens.newAdmin),
    });
    const legacyBody = (await legacyAdmin.json()) as { isPlatformAdmin: boolean };
    expect(legacyBody.isPlatformAdmin).toBe(false);

    const wrongPassword = await jsonRequest(fixture.app, "/api/dev/login-password", {
      method: "POST",
      body: JSON.stringify({ email: "super@example.com", password: "WrongPass#2026" }),
    });
    expect(wrongPassword.status).toBe(401);

    const login = await jsonRequest(fixture.app, "/api/dev/login-password", {
      method: "POST",
      body: JSON.stringify({ email: "SUPER@example.com", password: "SuperPass#2026" }),
    });
    expect(login.status).toBe(200);
    const loginBody = (await login.json()) as { token: string };
    const me = await fixture.app.request("/api/auth/me", {
      headers: bearer(loginBody.token),
    });
    expect(me.status).toBe(200);
    const meBody = (await me.json()) as {
      isPlatformAdmin: boolean;
      profile: { email: string; role: string };
    };
    expect(meBody.isPlatformAdmin).toBe(true);
    expect(meBody.profile).toMatchObject({ email: "super@example.com", role: "platform_admin" });

    const overview = await fixture.app.request("/api/admin/overview", {
      headers: bearer(loginBody.token),
    });
    expect(overview.status).toBe(200);

    // Client accounts created by the super admin are regular users.
    const created = await jsonRequest(fixture.app, "/api/admin/tenants", {
      method: "POST",
      headers: bearer(loginBody.token),
      body: JSON.stringify({
        name: "New Client Workspace",
        vertical: "clinic",
        timezone: "Asia/Kolkata",
        ownerName: "Client User",
        ownerEmail: "client@example.com",
        ownerPassword: "ClientPass#2026",
      }),
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      owner: { id: string; email: string };
    };
    expect(await fixture.store.getUser(createdBody.owner.id)).toMatchObject({
      email: "client@example.com",
      role: "user",
    });
  });

  it("creates, lists, and updates clinic appointments", async () => {
    const fixture = await createFixture();
    const startsAt = "2026-06-03T14:00:00.000Z";

    const created = await jsonRequest(fixture.app, "/api/appointments", {
      method: "POST",
      headers: bearer(fixture.tokens.clinicOwner),
      body: JSON.stringify({
        patientName: "Maya Patel",
        patientPhone: "+14155550111",
        startsAt,
        durationMinutes: 30,
        reason: "Annual physical",
      }),
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as { item: { id: string; status: string } };
    expect(createdBody.item.status).toBe("confirmed");

    const listed = await fixture.app.request("/api/appointments", {
      headers: bearer(fixture.tokens.clinicStaff),
    });
    expect(listed.status).toBe(200);
    const listedBody = (await listed.json()) as { items: Array<{ id: string }> };
    expect(listedBody.items).toHaveLength(1);

    const updated = await jsonRequest(fixture.app, `/api/appointments/${createdBody.item.id}`, {
      method: "PATCH",
      headers: bearer(fixture.tokens.clinicOwner),
      body: JSON.stringify({ status: "cancelled" }),
    });
    expect(updated.status).toBe(200);
    const updatedBody = (await updated.json()) as { item: { status: string } };
    expect(updatedBody.item.status).toBe("cancelled");

    const staffCreate = await jsonRequest(fixture.app, "/api/appointments", {
      method: "POST",
      headers: bearer(fixture.tokens.clinicStaff),
      body: JSON.stringify({
        patientName: "Liam Johnson",
        patientPhone: "+14155550122",
        startsAt,
        durationMinutes: 30,
      }),
    });
    expect(staffCreate.status).toBe(201);

    const wrongVertical = await fixture.app.request("/api/reservations", {
      headers: bearer(fixture.tokens.clinicOwner),
    });
    expect(wrongVertical.status).toBe(400);
  });

  it("rejects restaurant reservations outside business hours", async () => {
    const fixture = await createFixture();
    const outsideHours = await jsonRequest(fixture.app, "/api/reservations", {
      method: "POST",
      headers: bearer(fixture.tokens.restaurantOwner),
      body: JSON.stringify({
        guestName: "Late Guest",
        guestPhone: "+14155550111",
        startsAt: "2026-06-02T04:00:00.000Z",
        partySize: 2,
      }),
    });
    expect(outsideHours.status).toBe(400);

    const withinHours = await jsonRequest(fixture.app, "/api/reservations", {
      method: "POST",
      headers: bearer(fixture.tokens.restaurantOwner),
      body: JSON.stringify({
        guestName: "Lunch Guest",
        guestPhone: "+14155550112",
        startsAt: "2026-06-02T19:00:00.000Z",
        partySize: 2,
      }),
    });
    expect(withinHours.status).toBe(201);
    const reservationBody = (await withinHours.json()) as { item: { id: string } };
    const cancelled = await jsonRequest(
      fixture.app,
      `/api/reservations/${reservationBody.item.id}`,
      {
        method: "PATCH",
        headers: bearer(fixture.tokens.restaurantOwner),
        body: JSON.stringify({ status: "cancelled" }),
      },
    );
    expect(cancelled.status).toBe(200);
    expect(((await cancelled.json()) as { item: { status: string } }).item.status).toBe(
      "cancelled",
    );
  });

  it("applies knowledge setup and can replace an existing menu", async () => {
    const fixture = await createFixture();
    const first = await jsonRequest(fixture.app, "/api/knowledge/apply", {
      method: "POST",
      headers: bearer(fixture.tokens.restaurantOwner),
      body: JSON.stringify({
        businessName: "Test Restaurant Kitchen",
        knowledgeBase: "Open daily for pickup and delivery.",
        documentName: "menu.csv",
        menuItems: [
          {
            name: "Paneer Tikka",
            priceCents: 25000,
            availableQuantity: 8,
            category: "Starters",
          },
        ],
      }),
    });
    expect(first.status).toBe(200);
    const firstBody = (await first.json()) as {
      tenant: { name: string; knowledgeDocumentName: string | null };
    };
    expect(firstBody.tenant.name).toBe("Test Restaurant Kitchen");
    expect(firstBody.tenant.knowledgeDocumentName).toBe("menu.csv");

    const replacement = await jsonRequest(fixture.app, "/api/knowledge/apply", {
      method: "POST",
      headers: bearer(fixture.tokens.restaurantOwner),
      body: JSON.stringify({
        menuItems: [
          {
            name: "Masala Chai",
            priceCents: 8000,
            availableQuantity: 20,
            category: "Beverages",
          },
        ],
        replaceMenu: true,
      }),
    });
    expect(replacement.status).toBe(200);
    const menu = await fixture.store.listMenuItems(fixture.restaurant.id, {
      includeInactive: true,
    });
    expect(menu.find((item) => item.name === "Paneer Tikka")?.active).toBe(false);
    expect(menu.find((item) => item.name === "Masala Chai")?.active).toBe(true);
  });

  it("blocks knowledge uploads over 12,000 characters before AI processing", async () => {
    let llmCalls = 0;
    const fixture = await createFixture({
      llm: {
        complete: async () => ({ content: null, toolCalls: [] }),
        generateJson: async () => {
          llmCalls += 1;
          return "{}";
        },
      },
    });

    const rejected = await jsonRequest(fixture.app, "/api/knowledge/analyze", {
      method: "POST",
      headers: bearer(fixture.tokens.clinicOwner),
      body: JSON.stringify({ text: "a".repeat(12001), fileName: "big.txt" }),
    });
    expect(rejected.status).toBe(400);
    const rejectedBody = (await rejected.json()) as { error: { message: string } };
    expect(rejectedBody.error.message).toBe(
      "Please upload a document with 12,000 characters or less.",
    );
    expect(llmCalls).toBe(0);

    const accepted = await jsonRequest(fixture.app, "/api/knowledge/analyze", {
      method: "POST",
      headers: bearer(fixture.tokens.clinicOwner),
      body: JSON.stringify({ text: "a".repeat(12000), fileName: "limit.txt" }),
    });
    expect(accepted.status).toBe(200);
    expect(llmCalls).toBe(1);
  });

  it("lets a platform admin create a client login that can sign in immediately", async () => {
    const fixture = await createFixture();
    const created = await jsonRequest(fixture.app, "/api/admin/tenants", {
      method: "POST",
      headers: bearer(fixture.tokens.platformAdmin),
      body: JSON.stringify({
        name: "Asha's Kitchen",
        vertical: "restaurant",
        timezone: "Asia/Kolkata",
        serviceMode: "orders",
        currency: "INR",
        ownerName: "Asha Rao",
        ownerEmail: "  ASHA@Example.com ",
        ownerPassword: "StrongPass#2026",
      }),
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      tenant: { id: string; pendingOwnerEmail: string | null };
      ownerAccountCreated: boolean;
      owner: { id: string; email: string; name: string } | null;
    };
    expect(createdBody.ownerAccountCreated).toBe(true);
    expect(createdBody.owner?.email).toBe("asha@example.com");
    expect(createdBody.tenant.pendingOwnerEmail).toBeNull();

    const profile = await fixture.store.getUser(createdBody.owner!.id);
    expect(profile).toMatchObject({
      email: "asha@example.com",
      name: "Asha Rao",
      role: "user",
      tenantId: createdBody.tenant.id,
    });

    const login = await jsonRequest(fixture.app, "/api/dev/login-password", {
      method: "POST",
      body: JSON.stringify({ email: "asha@example.com", password: "StrongPass#2026" }),
    });
    expect(login.status).toBe(200);
    const loginBody = (await login.json()) as { token: string };
    const me = await fixture.app.request("/api/auth/me", {
      headers: bearer(loginBody.token),
    });
    expect(me.status).toBe(200);
    const meBody = (await me.json()) as {
      profile: { email: string; role: string };
      tenant: { id: string; name: string };
    };
    expect(meBody.profile.email).toBe("asha@example.com");
    expect(meBody.profile.role).toBe("user");
    expect(meBody.tenant).toMatchObject({ id: createdBody.tenant.id, name: "Asha's Kitchen" });

    const wrongPassword = await jsonRequest(fixture.app, "/api/dev/login-password", {
      method: "POST",
      body: JSON.stringify({ email: "asha@example.com", password: "WrongPass#2026" }),
    });
    expect(wrongPassword.status).toBe(401);

    const duplicate = await jsonRequest(fixture.app, "/api/admin/tenants", {
      method: "POST",
      headers: bearer(fixture.tokens.platformAdmin),
      body: JSON.stringify({
        name: "Duplicate Kitchen",
        vertical: "restaurant",
        timezone: "Asia/Kolkata",
        ownerName: "Asha Rao",
        ownerEmail: "asha@example.com",
        ownerPassword: "StrongPass#2026",
      }),
    });
    expect(duplicate.status).toBe(409);

    const missingName = await jsonRequest(fixture.app, "/api/admin/tenants", {
      method: "POST",
      headers: bearer(fixture.tokens.platformAdmin),
      body: JSON.stringify({
        name: "Incomplete Client",
        vertical: "clinic",
        timezone: "Asia/Kolkata",
        ownerEmail: "incomplete@example.com",
        ownerPassword: "StrongPass#2026",
      }),
    });
    expect(missingName.status).toBe(400);
  });

  it("normalizes admin owner invitations and completes the first sign-in", async () => {
    const fixture = await createFixture();
    const created = await jsonRequest(fixture.app, "/api/admin/tenants", {
      method: "POST",
      headers: bearer(fixture.tokens.platformAdmin),
      body: JSON.stringify({
        name: "Invited Workspace",
        vertical: "clinic",
        timezone: "America/New_York",
        ownerEmail: "  Owner@Example.COM ",
      }),
    });
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as {
      tenant: { id: string; pendingOwnerEmail: string | null };
    };
    expect(createdBody.tenant.pendingOwnerEmail).toBe("owner@example.com");
    const duplicateInvitation = await jsonRequest(fixture.app, "/api/admin/tenants", {
      method: "POST",
      headers: bearer(fixture.tokens.platformAdmin),
      body: JSON.stringify({
        name: "Duplicate Invitation",
        vertical: "clinic",
        timezone: "America/New_York",
        ownerEmail: "OWNER@example.com",
      }),
    });
    expect(duplicateInvitation.status).toBe(409);

    const signer = createDevTokenSigner(fixture.config.devJwtSecret!);
    const invitedToken = await signer({
      sub: "usr_invited_owner",
      email: "OWNER@EXAMPLE.COM",
      name: "Invited Owner",
    });
    const me = await fixture.app.request("/api/auth/me", {
      headers: bearer(invitedToken),
    });
    expect(me.status).toBe(200);
    const meBody = (await me.json()) as {
      profile: { role: string; tenantId: string };
      tenant: { id: string };
    };
    expect(meBody.profile.role).toBe("user");
    expect(meBody.profile.tenantId).toBe(createdBody.tenant.id);
    expect(meBody.tenant.id).toBe(createdBody.tenant.id);
    expect((await fixture.store.getTenant(createdBody.tenant.id))?.pendingOwnerEmail).toBeNull();
  });

  it("does not let an existing workspace user claim a second invitation", async () => {
    const fixture = await createFixture();
    const create = await jsonRequest(fixture.app, "/api/admin/tenants", {
      method: "POST",
      headers: bearer(fixture.tokens.platformAdmin),
      body: JSON.stringify({
        name: "Another Workspace",
        vertical: "restaurant",
        timezone: "America/Los_Angeles",
        ownerEmail: "owner@clinic.test",
      }),
    });
    expect(create.status).toBe(409);

    await fixture.store.updateTenant(fixture.restaurant.id, {
      pendingOwnerEmail: "OWNER@CLINIC.TEST",
    });
    const me = await fixture.app.request("/api/auth/me", {
      headers: bearer(
        await createDevTokenSigner(fixture.config.devJwtSecret!)({
          sub: "usr_clinic_owner",
          email: "OWNER@CLINIC.TEST",
          name: "Clinic Owner",
        }),
      ),
    });
    expect(me.status).toBe(200);
    const body = (await me.json()) as {
      tenant: { id: string } | null;
    };
    expect(body.tenant?.id).toBe(fixture.clinic.id);
    expect((await fixture.store.getTenant(fixture.restaurant.id))?.pendingOwnerEmail).toBe(
      "OWNER@CLINIC.TEST",
    );
  });

  it("assigns and releases phone numbers", async () => {
    const fixture = await createFixture();
    const created = await jsonRequest(fixture.app, "/api/phone-numbers", {
      method: "POST",
      headers: bearer(fixture.tokens.clinicOwner),
      body: JSON.stringify({
        e164: "+15550109999",
        label: "Second line",
        agentId: "agt_clinic",
      }),
    });
    expect(created.status).toBe(201);
    expect((await fixture.store.getTenant(fixture.clinic.id))?.phone).toBe("+15550109999");

    const second = await jsonRequest(fixture.app, "/api/phone-numbers", {
      method: "POST",
      headers: bearer(fixture.tokens.clinicOwner),
      body: JSON.stringify({
        e164: "+15550109998",
        label: "Third line",
        agentId: "agt_clinic",
      }),
    });
    expect(second.status).toBe(201);
    expect((await fixture.store.getTenant(fixture.clinic.id))?.phone).toBe("+15550109999");

    const duplicate = await jsonRequest(fixture.app, "/api/phone-numbers", {
      method: "POST",
      headers: bearer(fixture.tokens.clinicOwner),
      body: JSON.stringify({
        e164: "+15550109999",
        label: "Second line",
        agentId: "agt_clinic",
      }),
    });
    expect(duplicate.status).toBe(409);

    const deleted = await fixture.app.request(
      `/api/phone-numbers/${encodeURIComponent("+15550109999")}`,
      {
        method: "DELETE",
        headers: bearer(fixture.tokens.clinicOwner),
      },
    );
    expect(deleted.status).toBe(204);
    expect(await fixture.store.getPhoneNumber("+15550109999")).toBeNull();
    expect((await fixture.store.getTenant(fixture.clinic.id))?.phone).toBe("+15550102030");

    const deletedSecond = await fixture.app.request(
      `/api/phone-numbers/${encodeURIComponent("+15550109998")}`,
      {
        method: "DELETE",
        headers: bearer(fixture.tokens.clinicOwner),
      },
    );
    expect(deletedSecond.status).toBe(204);
    expect((await fixture.store.getTenant(fixture.clinic.id))?.phone).toBe("+15550102030");

    const deletedOriginal = await fixture.app.request(
      `/api/phone-numbers/${encodeURIComponent("+15550102030")}`,
      {
        method: "DELETE",
        headers: bearer(fixture.tokens.clinicOwner),
      },
    );
    expect(deletedOriginal.status).toBe(204);
    expect((await fixture.store.getTenant(fixture.clinic.id))?.phone).toBeNull();
  });

  it("keeps calls tenant scoped", async () => {
    const fixture = await createFixture();
    await fixture.store.createCall({
      id: "CA_restaurant",
      tenantId: fixture.restaurant.id,
      agentId: "agt_restaurant",
      direction: "inbound",
      from: "+12065550111",
      to: "+15550104050",
      status: "completed",
      startedAt: NOW.toISOString(),
      endedAt: NOW.toISOString(),
      durationSeconds: 60,
      transcript: [],
      outcome: "Answered",
      bookingId: null,
      messageId: null,
    });

    const crossTenant = await fixture.app.request("/api/calls/CA_restaurant", {
      headers: bearer(fixture.tokens.clinicOwner),
    });
    expect(crossTenant.status).toBe(404);

    const own = await fixture.app.request("/api/calls/CA_restaurant", {
      headers: bearer(fixture.tokens.restaurantOwner),
    });
    expect(own.status).toBe(200);
  });

  it("adjusts restaurant stock atomically and restores it on cancellation", async () => {
    const fixture = await createFixture();
    const createdMenu = await jsonRequest(fixture.app, "/api/menu", {
      method: "POST",
      headers: bearer(fixture.tokens.restaurantOwner),
      body: JSON.stringify({
        name: "Test Thali",
        description: "A test meal",
        priceCents: 12000,
        availableQuantity: 3,
        unit: "plate",
        category: "Mains",
      }),
    });
    expect(createdMenu.status).toBe(201);
    const menuBody = (await createdMenu.json()) as { item: { id: string } };

    const adjusted = await jsonRequest(fixture.app, `/api/menu/${menuBody.item.id}/stock`, {
      method: "PATCH",
      headers: bearer(fixture.tokens.restaurantOwner),
      body: JSON.stringify({ delta: -1 }),
    });
    expect(adjusted.status).toBe(200);
    expect(
      ((await adjusted.json()) as { item: { availableQuantity: number } }).item.availableQuantity,
    ).toBe(2);

    const duplicateLines = await jsonRequest(fixture.app, "/api/orders", {
      method: "POST",
      headers: bearer(fixture.tokens.restaurantOwner),
      body: JSON.stringify({
        customerName: "Duplicate Lines",
        customerPhone: "+14155550113",
        items: [
          { menuItemId: menuBody.item.id, quantity: 2 },
          { menuItemId: menuBody.item.id, quantity: 2 },
        ],
        fulfillment: "pickup",
      }),
    });
    expect(duplicateLines.status).toBe(400);

    const belowZero = await jsonRequest(fixture.app, `/api/menu/${menuBody.item.id}/stock`, {
      method: "PATCH",
      headers: bearer(fixture.tokens.restaurantOwner),
      body: JSON.stringify({ delta: -3 }),
    });
    expect(belowZero.status).toBe(400);

    const order = await jsonRequest(fixture.app, "/api/orders", {
      method: "POST",
      headers: bearer(fixture.tokens.restaurantOwner),
      body: JSON.stringify({
        customerName: "Test Customer",
        customerPhone: "+14155550111",
        items: [{ menuItemId: menuBody.item.id, quantity: 2 }],
        fulfillment: "pickup",
      }),
    });
    expect(order.status).toBe(201);
    const orderBody = (await order.json()) as {
      item: { id: string; status: string };
    };
    expect(orderBody.item.status).toBe("confirmed");
    expect(
      (await fixture.store.getMenuItem(fixture.restaurant.id, menuBody.item.id))?.availableQuantity,
    ).toBe(0);

    const cancelled = await jsonRequest(fixture.app, `/api/orders/${orderBody.item.id}`, {
      method: "PATCH",
      headers: bearer(fixture.tokens.restaurantOwner),
      body: JSON.stringify({ status: "cancelled" }),
    });
    expect(cancelled.status).toBe(200);
    expect(
      (await fixture.store.getMenuItem(fixture.restaurant.id, menuBody.item.id))?.availableQuantity,
    ).toBe(2);

    const cancelledAgain = await jsonRequest(fixture.app, `/api/orders/${orderBody.item.id}`, {
      method: "PATCH",
      headers: bearer(fixture.tokens.restaurantOwner),
      body: JSON.stringify({ status: "cancelled" }),
    });
    expect(cancelledAgain.status).toBe(200);
    expect(
      (await fixture.store.getMenuItem(fixture.restaurant.id, menuBody.item.id))?.availableQuantity,
    ).toBe(2);

    const reopened = await jsonRequest(fixture.app, `/api/orders/${orderBody.item.id}`, {
      method: "PATCH",
      headers: bearer(fixture.tokens.restaurantOwner),
      body: JSON.stringify({ status: "confirmed" }),
    });
    expect(reopened.status).toBe(400);

    const completedOrder = await jsonRequest(fixture.app, "/api/orders", {
      method: "POST",
      headers: bearer(fixture.tokens.restaurantOwner),
      body: JSON.stringify({
        customerName: "Completed Customer",
        customerPhone: "+14155550114",
        items: [{ menuItemId: menuBody.item.id, quantity: 1 }],
        fulfillment: "pickup",
      }),
    });
    expect(completedOrder.status).toBe(201);
    const completedBody = (await completedOrder.json()) as { item: { id: string } };
    const markedCompleted = await jsonRequest(fixture.app, `/api/orders/${completedBody.item.id}`, {
      method: "PATCH",
      headers: bearer(fixture.tokens.restaurantOwner),
      body: JSON.stringify({ status: "completed" }),
    });
    expect(markedCompleted.status).toBe(200);
    const cancelCompleted = await jsonRequest(fixture.app, `/api/orders/${completedBody.item.id}`, {
      method: "PATCH",
      headers: bearer(fixture.tokens.restaurantOwner),
      body: JSON.stringify({ status: "cancelled" }),
    });
    expect(cancelCompleted.status).toBe(400);
    expect(
      (await fixture.store.getMenuItem(fixture.restaurant.id, menuBody.item.id))?.availableQuantity,
    ).toBe(1);
  });

  it("returns validation details for malformed input", async () => {
    const fixture = await createFixture();
    const response = await jsonRequest(fixture.app, "/api/phone-numbers", {
      method: "POST",
      headers: bearer(fixture.tokens.clinicOwner),
      body: JSON.stringify({ e164: "555-0100", label: "Bad", agentId: "agt_clinic" }),
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as {
      error: { code: string; details: { fields: Record<string, unknown> } };
    };
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.details.fields.e164).toBeDefined();
  });
});

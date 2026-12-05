import { render, screen, fireEvent, within, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import MonthlyReport from "./MonthlyReport";

// ── Fixtures ────────────────────────────────────────────────────────────────
// Month fixed = 2026-10. Day 1 = Present (with times), day 3 = Absent (no times).
const db = vi.hoisted(() => ({
  tables: {
    mechanic_list: [{ id: 7, firstname: "Vikram", lastname: "Kumar", image_path: null, status: 1 }],
    attendance_list: [
      {
        id: 11,
        mechanic_id: 7,
        curr_date: "2026-10-01",
        status: 1,
        time_in: "12:16:00",
        time_out: "18:00:00",
      },
      { id: 13, mechanic_id: 7, curr_date: "2026-10-03", status: 2, time_in: null, time_out: null },
      // P3: purana din + check-in + checkout nahi → "Close pending" button ka fixture
      {
        id: 14,
        mechanic_id: 7,
        curr_date: "2026-10-04",
        status: 1,
        time_in: "10:05:00",
        time_out: null,
      },
    ],
    staff_duty_schedule: [] as Array<{
      mechanic_id: number;
      duty_start: string;
      duty_end: string;
      break_minutes: number;
      effective_from: string;
    }>,
    system_info: [],
  },
}));

vi.mock("@/lib/supabase", () => {
  const makeQuery = (rows: unknown[]) => {
    const q: Record<string, unknown> = {};
    const chain = () => q;
    ["select", "eq", "gte", "lte", "order", "in", "update", "lt", "is", "not"].forEach((m) => {
      q[m] = chain;
    });
    q.then = (onFulfilled: unknown, onRejected: unknown) =>
      Promise.resolve({ data: rows, error: null }).then(onFulfilled as never, onRejected as never);
    return q;
  };
  return {
    supabase: {
      from: (table: string) => makeQuery((db.tables as Record<string, unknown[]>)[table] ?? []),
    },
  };
});

vi.mock("@/lib/activity", () => ({ logActivity: vi.fn().mockResolvedValue(undefined) }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams("view=report&month=2026-10"),
}));

vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: unknown; alt?: string }) => (
    <span data-testid="next-img" data-src={String(src)} aria-label={alt} />
  ),
}));

vi.mock("./AttendanceModal", () => ({
  default: ({ mechanicName, date }: { mechanicName: string; date: string }) => (
    <div data-testid="edit-modal">
      {mechanicName} {date}
    </div>
  ),
}));

vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
  default: { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

const mobileRoot = () => document.querySelector("div.md\\:hidden") as HTMLElement;
const cell = (name: RegExp) => within(mobileRoot()).getByRole("button", { name });
// Desktop + mobile dono same aria-label rakhte hain → hamesha mobile scope me
// query karo (warna "found multiple elements").
const findCell = (name: RegExp) =>
  waitFor(() => within(mobileRoot()).getByRole("button", { name }));

const renderReport = (userRole: "admin" | "staff" | "developer") => {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MonthlyReport userRole={userRole} mechanicId={7} />
    </QueryClientProvider>
  );
};

describe("MonthlyReport compact cells + detail tooltip", () => {
  // Clock lock: warna status (future/past) real date par depend karta.
  beforeAll(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-10-05T12:00:00+05:30"));
  });
  afterAll(() => {
    vi.useRealTimers();
  });

  it("cell me date kabhi hide nahi hota — saath me hours ya status letter", async () => {
    renderReport("admin");

    // Day 1 (Present + dono time) → date + WORKED HOURS (salary-relevant)
    const present = await findCell(/^1 Present/);
    expect(present).toHaveTextContent("5h44m");

    // Day 3 (Absent, koi time nahi) → date + status letter
    const absent = cell(/^3 Absent/);
    expect(absent).toHaveTextContent("3A");

    // Upcoming (status 0) → sirf date, koi letter/hours nahi; future locked.
    const upcoming = within(mobileRoot()).getByLabelText(/^31 Upcoming/);
    expect(upcoming).toHaveTextContent("31");
    expect(upcoming).not.toHaveTextContent(/[PHA]$/);
    expect(upcoming).not.toHaveAttribute("role", "button");

    // Naam ke sath duty time (desktop row + mobile card dono me render hote hain)
    expect(screen.getAllByText(/Duty 10:00 – 20:00/).length).toBeGreaterThan(0);
  });

  it("All Staff overview me saare staff cards ek saath hain — toggle se calendar khulta hai", async () => {
    renderReport("admin");

    const overview = await screen.findByTestId("staff-overview");
    expect(within(overview).getByText("Vikram Kumar")).toBeInTheDocument();
    expect(overview.querySelector("table")).toBeNull();
    // Default overview me detailed calendar render nahi hota.
    expect(screen.queryByTestId("pc-calendar")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("layout-calendar"));
    expect(await screen.findByTestId("pc-calendar")).toBeInTheDocument();
    expect(screen.queryByTestId("staff-overview")).not.toBeInTheDocument();
  });

  it("PC calendar cell me In, Out aur Work time dikhte hain — table nahi (no h-scroll)", async () => {
    renderReport("admin");

    fireEvent.click(await screen.findByTestId("layout-calendar"));
    const pc = await screen.findByTestId("pc-calendar");
    const day1 = within(pc).getByRole("button", { name: /^1 Present/ });
    expect(day1).toHaveTextContent("In");
    expect(day1).toHaveTextContent("12:16 PM");
    expect(day1).toHaveTextContent("Out");
    expect(day1).toHaveTextContent("6:00 PM");
    expect(day1).toHaveTextContent("Work");
    expect(day1).toHaveTextContent("5h 44m");

    // 31-column heatmap table hi horizontal scroll ka source tha — ab nahi.
    expect(pc.querySelector("table")).toBeNull();
  });

  it("8+ staff par calendar me chips ki jagah compact dropdown aata hai", async () => {
    for (let i = 0; i < 8; i++) {
      db.tables.mechanic_list.push({
        id: 100 + i,
        firstname: `Staff${i}`,
        lastname: "Test",
        image_path: null,
        status: 1,
      });
    }
    try {
      renderReport("admin");
      fireEvent.click(await screen.findByTestId("layout-calendar"));
      const pc = await screen.findByTestId("pc-calendar");
      expect(within(pc).getByRole("combobox")).toBeInTheDocument();
      // Chips render nahi hote — dropdown hi selector hai.
      expect(within(pc).queryByRole("button", { name: /Vikram Kumar/ })).not.toBeInTheDocument();
    } finally {
      db.tables.mechanic_list.splice(1, 8);
    }
  });

  it("click se tooltip khulta hai — date, status, In, Out, Total; hover se nahi", async () => {
    renderReport("admin");

    const present = await findCell(/^1 Present/);
    // Hover sirf visual hai — tooltip open nahi hota (flicker fix).
    fireEvent.mouseOver(present);
    expect(screen.queryByTestId("day-tip")).not.toBeInTheDocument();

    fireEvent.click(present);

    const tip = screen.getByTestId("day-tip");
    expect(tip).toHaveTextContent(/01 Oct, 2026/);
    expect(tip).toHaveTextContent("Present");
    expect(tip).toHaveTextContent("12:16 PM");
    expect(tip).toHaveTextContent("6:00 PM");
    expect(tip).toHaveTextContent("5h 44m");
    // Tooltip me Duty TIME (range) + lambai
    expect(tip).toHaveTextContent("10:00 – 20:00");

    // Bahar click = band (click-only tooltip).
    fireEvent.mouseDown(document.body);
    await waitFor(() => expect(screen.queryByTestId("day-tip")).not.toBeInTheDocument());
  });

  it("future dates locked hain — na button, na tooltip, na edit", async () => {
    renderReport("admin");
    await findCell(/^1 Present/);

    // Fake clock = 05 Oct; 6 Oct se aage future hai.
    const future = within(mobileRoot()).getByLabelText(/^6 Upcoming/);
    expect(future).not.toHaveAttribute("role", "button");
    fireEvent.click(future);
    expect(screen.queryByTestId("day-tip")).not.toBeInTheDocument();

    // Detailed PC calendar me bhi future locked.
    fireEvent.click(screen.getByTestId("layout-calendar"));
    const pc = await screen.findByTestId("pc-calendar");
    const futurePc = within(pc).getByLabelText(/^6 Upcoming/);
    expect(futurePc).not.toHaveAttribute("role", "button");
    fireEvent.click(futurePc);
    expect(screen.queryByTestId("day-tip")).not.toBeInTheDocument();
    expect(screen.queryByTestId("edit-modal")).not.toBeInTheDocument();
  });

  it("aaj ki date interactive hai — attendance na hone par bhi detail khulti hai", async () => {
    renderReport("admin");

    // Fake clock = 05 Oct (status 0/Upcoming, lekin current date hai).
    const today = await findCell(/^5 Upcoming/);
    fireEvent.click(today);
    expect(screen.getByTestId("day-tip")).toHaveTextContent(/05 Oct, 2026/);
  });

  it("click se tooltip khulta hai; admin ko Edit milta hai jo modal kholta hai", async () => {
    renderReport("admin");

    const present = await findCell(/^1 Present/);
    fireEvent.click(present);

    const tip = screen.getByTestId("day-tip");
    expect(within(tip).getByRole("button", { name: /Edit/ })).toBeInTheDocument();
    // Abhi tak modal nahi khula
    expect(screen.queryByTestId("edit-modal")).not.toBeInTheDocument();

    fireEvent.click(within(tip).getByRole("button", { name: /Edit/ }));
    expect(screen.getByTestId("edit-modal")).toHaveTextContent("Vikram Kumar 2026-10-01");
  });

  it("staff ke liye Edit nahi, par click/tap se detail dikhta hai", async () => {
    renderReport("staff");

    const present = await findCell(/^1 Present/);
    fireEvent.click(present);

    const tip = screen.getByTestId("day-tip");
    expect(tip).toHaveTextContent(/01 Oct, 2026/);
    expect(tip).toHaveTextContent("12:16 PM");
    expect(within(tip).queryByRole("button", { name: /Edit/ })).not.toBeInTheDocument();
    expect(screen.queryByTestId("edit-modal")).not.toBeInTheDocument();
  });

  it("click se khula tooltip Esc se band hota hai", async () => {
    renderReport("admin");

    const present = await findCell(/^1 Present/);
    fireEvent.click(present);
    expect(screen.getByTestId("day-tip")).toBeInTheDocument();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("day-tip")).not.toBeInTheDocument();
  });

  it("purane pending din par admin ko 'Close pending' button milta hai — confirm ke baad close", async () => {
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    const { toast } = await import("@/lib/toast");
    renderReport("admin");

    const btn = await screen.findByRole("button", { name: /Close 1 pending/i });
    fireEvent.click(btn);

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith(expect.stringContaining("1 pending day(s) closed"))
    );
    confirmSpy.mockRestore();
  });

  it("staff ko 'Close pending' button dikh hi nahi", async () => {
    renderReport("staff");
    await findCell(/^1 Present/);
    expect(screen.queryByRole("button", { name: /Close \d+ pending/i })).not.toBeInTheDocument();
  });

  it("§9: tooltip Duty = current/DB duty + 'us din' note jab day purani duty par ho", async () => {
    // Mid-month change (eff Oct 3): day1 purani duty (DEFAULT) par,
    // label/tooltip aaj (fake clock = Oct 5) basis par → DB/modal match.
    db.tables.staff_duty_schedule.push({
      mechanic_id: 7,
      duty_start: "11:00:00",
      duty_end: "19:00:00",
      break_minutes: 0,
      effective_from: "2026-10-03",
    });
    try {
      renderReport("admin");
      const day1 = await findCell(/^1 Present/);
      fireEvent.click(day1);

      const tip = screen.getByTestId("day-tip");
      // Current duty (labelBasis) hi tooltip me dikhti hai — DB se match
      expect(tip).toHaveTextContent("11:00 – 19:00");
      // Us din ki purani duty sirf note me
      expect(tip).toHaveTextContent("us din 10:00 – 20:00");
      // Naam ke neeche label bhi wahi (donom me parity)
      expect(screen.getAllByText(/Duty 11:00 – 19:00/).length).toBeGreaterThan(0);
    } finally {
      db.tables.staff_duty_schedule.pop();
    }
  });

  it("naam ke neeche mahine ka Total working hours (MTD minutes) dikhta hai", async () => {
    renderReport("admin");
    await findCell(/^1 Present/);

    // Day1: 12:16→18:00 = 344m · Day4: 10:05→auto 20:00 = 595m → 939m = 15h 39m
    const totals = await screen.findAllByTitle(/Mahine ki total working hours/);
    expect(totals.length).toBeGreaterThan(0);
    totals.forEach((t) => {
      expect(t).toHaveTextContent("Total 15h 39m");
      expect(t.getAttribute("title")).toContain("939 min");
    });
  });
});

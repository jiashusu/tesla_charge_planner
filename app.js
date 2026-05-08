const form = document.querySelector("#plannerForm");
const errorBox = document.querySelector("#errorBox");
const toast = document.querySelector("#toast");

const fields = {
  currentSoc: document.querySelector("#currentSoc"),
  targetSoc: document.querySelector("#targetSoc"),
  fullChargeHours: document.querySelector("#fullChargeHours"),
  maxAmps: document.querySelector("#maxAmps"),
  slowAmps: document.querySelector("#slowAmps"),
  minAmps: document.querySelector("#minAmps"),
  taperStartSoc: document.querySelector("#taperStartSoc"),
  fullRateFactor: document.querySelector("#fullRateFactor"),
};

const output = {
  timeSummary: document.querySelector("#timeSummary"),
  targetTimeGroups: document.querySelector("#targetTimeGroups"),
  recommendTitle: document.querySelector("#recommendTitle"),
  recommendPill: document.querySelector("#recommendPill"),
  recommendAction: document.querySelector("#recommendAction"),
  recommendResult: document.querySelector("#recommendResult"),
  recommendNote: document.querySelector("#recommendNote"),
  calendarButton: document.querySelector("#calendarButton"),
  copyButton: document.querySelector("#copyButton"),
  switchCard: document.querySelector("#switchCard"),
  switchPill: document.querySelector("#switchPill"),
  switchTimeline: document.querySelector("#switchTimeline"),
  switchNote: document.querySelector("#switchNote"),
  switchCalendarButton: document.querySelector("#switchCalendarButton"),
};

let currentPlan = null;
let selectedTargetTime = null;
let availableTargetTimes = [];
let toastTimer = null;

function numberValue(input) {
  return Number.parseFloat(input.value);
}

function fmtDuration(minutes) {
  const rounded = Math.round(Math.abs(minutes));
  const hours = Math.floor(rounded / 60);
  const mins = rounded % 60;
  if (hours && mins) return `${hours}小时${mins}分钟`;
  if (hours) return `${hours}小时`;
  return `${mins}分钟`;
}

function fmtClock(date) {
  return date.toLocaleTimeString("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function fmtDateTime(date) {
  return date.toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

function sameMinute(a, b) {
  return Math.round(a.getTime() / 60000) === Math.round(b.getTime() / 60000);
}

function minutesBetween(start, end) {
  return (end.getTime() - start.getTime()) / 60000;
}

function rateFactorAtSoc(soc, taperStartSoc, fullRateFactor) {
  if (soc <= taperStartSoc) return 1;
  const span = 100 - taperStartSoc;
  const progress = Math.min(1, Math.max(0, (soc - taperStartSoc) / span));
  return 1 - progress * (1 - fullRateFactor);
}

function basePctPerMinute(amps, fullChargeHoursAt30a) {
  return amps / 30 / ((fullChargeHoursAt30a * 60) / 100);
}

function minutesForSocRange(startSoc, targetSoc, amps, fullChargeHoursAt30a, taperStartSoc, fullRateFactor) {
  if (targetSoc <= startSoc) return 0;
  const baseRate = basePctPerMinute(amps, fullChargeHoursAt30a);
  let totalMinutes = 0;
  let soc = startSoc;
  const step = 0.05;

  while (soc < targetSoc - 0.00001) {
    const nextSoc = Math.min(targetSoc, soc + step);
    const midSoc = (soc + nextSoc) / 2;
    const effectiveRate = baseRate * rateFactorAtSoc(midSoc, taperStartSoc, fullRateFactor);
    totalMinutes += (nextSoc - soc) / effectiveRate;
    soc = nextSoc;
  }

  return totalMinutes;
}

function socAfterMinutes(startSoc, minutes, amps, fullChargeHoursAt30a, taperStartSoc, fullRateFactor) {
  let low = startSoc;
  let high = 100;

  for (let i = 0; i < 34; i += 1) {
    const mid = (low + high) / 2;
    const needed = minutesForSocRange(startSoc, mid, amps, fullChargeHoursAt30a, taperStartSoc, fullRateFactor);
    if (needed <= minutes) {
      low = mid;
    } else {
      high = mid;
    }
  }

  return low;
}

function ampsNeededForWindow(startSoc, targetSoc, availableMinutes, fullChargeHoursAt30a, taperStartSoc, fullRateFactor) {
  const minutesAt30a = minutesForSocRange(startSoc, targetSoc, 30, fullChargeHoursAt30a, taperStartSoc, fullRateFactor);
  return (30 * minutesAt30a) / availableMinutes;
}

function stepHtml(number, title, detail) {
  return `
    <div class="step">
      <div class="dot">${number}</div>
      <div>
        <strong>${title}</strong>
        <span>${detail}</span>
      </div>
    </div>
  `;
}

function showToast(message) {
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 2200);
}

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
  currentPlan = null;
  availableTargetTimes = [];
  output.timeSummary.textContent = message;
  output.targetTimeGroups.innerHTML = "";
  output.switchCard.hidden = true;
}

function clearError() {
  errorBox.textContent = "";
  errorBox.hidden = true;
}

function utcStamp(date) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function escapeIcsText(value) {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\n/g, "\\n");
}

function buildIcsEvent(event) {
  const start = event.date;
  const end = new Date(start.getTime() + 10 * 60_000);
  const created = new Date();
  const uid = `tesla-charge-${start.getTime()}@teslachargeplanner`;
  const description = `${event.description}\n\n来自 Tesla 充电规划器。`;

  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Tesla Charge Planner//CN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${uid}`,
    `DTSTAMP:${utcStamp(created)}`,
    `DTSTART:${utcStamp(start)}`,
    `DTEND:${utcStamp(end)}`,
    `SUMMARY:${escapeIcsText(event.title)}`,
    `DESCRIPTION:${escapeIcsText(description)}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT5M",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escapeIcsText(event.title)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

function downloadCalendar(event) {
  if (!event) return;
  const blob = new Blob([buildIcsEvent(event)], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "tesla-charge-reminder.ics";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast("已生成日历提醒");
}

async function copyText(text) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
  }
  showToast("已复制设置");
}

function ceilToSlot(date, minutes) {
  const slotMs = minutes * 60000;
  return new Date(Math.ceil(date.getTime() / slotMs) * slotMs);
}

function addMinutes(date, minutes) {
  return new Date(date.getTime() + minutes * 60000);
}

function targetGroupLabel(date, now) {
  const startToday = new Date(now);
  startToday.setHours(0, 0, 0, 0);
  const startDate = new Date(date);
  startDate.setHours(0, 0, 0, 0);
  const dayDiff = Math.round((startDate.getTime() - startToday.getTime()) / 86400000);
  const hour = date.getHours();

  if (dayDiff === 0) return hour >= 17 ? "今晚" : "今天";
  if (dayDiff === 1 && hour < 12) return "明早";
  if (dayDiff === 1 && hour >= 18) return "明晚";
  if (dayDiff === 1) return "明天";
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

function optionKey(date) {
  return String(Math.round(date.getTime() / 60000));
}

function buildTargetTimeOptions(values) {
  const {
    now,
    currentSoc,
    targetSoc,
    fullChargeHours,
    maxAmps,
    slowAmps,
    taperStartSoc,
    fullRateFactor,
  } = values;
  const fastestMinutes = minutesForSocRange(currentSoc, targetSoc, maxAmps, fullChargeHours, taperStartSoc, fullRateFactor);
  const slowestMinutes = minutesForSocRange(currentSoc, targetSoc, slowAmps, fullChargeHours, taperStartSoc, fullRateFactor);
  const fastestFinish = addMinutes(now, fastestMinutes);
  const slowestFinish = addMinutes(now, slowestMinutes);
  const options = [{ date: fastestFinish, fastest: true }];
  const seen = new Set([optionKey(fastestFinish)]);
  let cursor = ceilToSlot(fastestFinish, minutesBetween(now, fastestFinish) <= 720 ? 30 : 60);

  while (cursor.getTime() <= slowestFinish.getTime() + 1000) {
    const key = optionKey(cursor);
    if (!seen.has(key) && cursor.getTime() >= fastestFinish.getTime() - 1000) {
      options.push({ date: new Date(cursor), fastest: false });
      seen.add(key);
    }
    const nextStep = minutesBetween(now, cursor) < 720 ? 30 : 60;
    cursor = addMinutes(cursor, nextStep);
  }

  return {
    options,
    fastestFinish,
    slowestFinish,
    fastestMinutes,
    slowestMinutes,
  };
}

function renderTargetTimeOptions(groups, selectedKey) {
  output.targetTimeGroups.innerHTML = "";
  groups.forEach((group) => {
    const section = document.createElement("section");
    section.className = "target-time-group";
    const title = document.createElement("h3");
    title.textContent = group.label;
    const grid = document.createElement("div");
    grid.className = "target-time-grid";

    group.options.forEach((option) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "target-time-button";
      button.dataset.time = String(option.date.getTime());
      button.setAttribute("aria-pressed", optionKey(option.date) === selectedKey ? "true" : "false");
      button.innerHTML = `<strong>${fmtClock(option.date)}</strong>${option.fastest ? "<span>最快</span>" : ""}`;
      grid.append(button);
    });

    section.append(title, grid);
    output.targetTimeGroups.append(section);
  });
}

function groupTargetTimeOptions(options, now) {
  const groups = [];
  const byLabel = new Map();

  options.forEach((option) => {
    const label = targetGroupLabel(option.date, now);
    if (!byLabel.has(label)) {
      const group = { label, options: [] };
      byLabel.set(label, group);
      groups.push(group);
    }
    byLabel.get(label).options.push(option);
  });

  return groups;
}

function buildFastSlowPlan(values) {
  const {
    currentSoc,
    targetSoc,
    availableMinutes,
    targetTime,
    fullChargeHours,
    maxAmps,
    slowAmps,
    taperStartSoc,
    fullRateFactor,
    now,
  } = values;
  const fastOnlyMinutes = minutesForSocRange(currentSoc, targetSoc, maxAmps, fullChargeHours, taperStartSoc, fullRateFactor);

  if (fastOnlyMinutes > availableMinutes + 0.25) return null;

  let low = 0;
  let high = Math.min(fastOnlyMinutes, availableMinutes);
  for (let i = 0; i < 34; i += 1) {
    const mid = (low + high) / 2;
    const midSoc = socAfterMinutes(currentSoc, mid, maxAmps, fullChargeHours, taperStartSoc, fullRateFactor);
    const totalMinutes = mid + minutesForSocRange(midSoc, targetSoc, slowAmps, fullChargeHours, taperStartSoc, fullRateFactor);
    if (totalMinutes > availableMinutes) {
      low = mid;
    } else {
      high = mid;
    }
  }

  const fastMinutes = high;
  const switchTime = addMinutes(now, fastMinutes);
  const switchSoc = socAfterMinutes(currentSoc, fastMinutes, maxAmps, fullChargeHours, taperStartSoc, fullRateFactor);
  const slowMinutes = minutesBetween(switchTime, targetTime);

  if (slowMinutes < 5) return null;

  return {
    kind: "switch",
    pill: `${fmtClock(switchTime)} 切换`,
    switchTime,
    switchSoc,
    copyText: `现在设 ${maxAmps}A，${fmtClock(switchTime)} 电量约 ${switchSoc.toFixed(1)}% 时切到 ${slowAmps}A，预计 ${fmtClock(targetTime)} 到 ${targetSoc.toFixed(0)}%。`,
    reminder: {
      title: `Tesla 切到 ${slowAmps}A`,
      date: switchTime,
      description: `把 Tesla 充电电流从 ${maxAmps}A 切到 ${slowAmps}A。切换时电量约 ${switchSoc.toFixed(1)}%，预计 ${fmtClock(targetTime)} 到 ${targetSoc.toFixed(0)}%。`,
    },
    timeline: [
      stepHtml("1", `现在设 ${maxAmps}A`, `先快速补电，持续 ${fmtDuration(fastMinutes)}。`),
      stepHtml("2", `${fmtClock(switchTime)} 切到 ${slowAmps}A`, `切换时电量约 ${switchSoc.toFixed(1)}%。`),
      stepHtml("3", `${fmtClock(targetTime)} 到目标`, `之后保持 ${slowAmps}A，理论上达到 ${targetSoc.toFixed(0)}%。`),
    ],
    note: `备用方案会多一次提醒，但可以先用 ${maxAmps}A 更快补到较高电量。`,
  };
}

function renderRecommendation(recommendation) {
  output.recommendTitle.textContent = recommendation.title;
  output.recommendPill.textContent = recommendation.pill;
  output.recommendAction.textContent = recommendation.action;
  output.recommendResult.textContent = recommendation.result;
  output.recommendNote.textContent = recommendation.note;
  output.calendarButton.hidden = true;
}

function readValues() {
  return {
    now: new Date(),
    currentSoc: numberValue(fields.currentSoc),
    targetSoc: numberValue(fields.targetSoc),
    fullChargeHours: numberValue(fields.fullChargeHours),
    maxAmps: numberValue(fields.maxAmps),
    slowAmps: numberValue(fields.slowAmps),
    minAmps: numberValue(fields.minAmps),
    taperStartSoc: numberValue(fields.taperStartSoc),
    fullRateFactor: numberValue(fields.fullRateFactor),
  };
}

function validateValues(values) {
  if (!Number.isFinite(values.currentSoc) || !Number.isFinite(values.targetSoc)) {
    return "请输入当前电量和目标电量。";
  }
  if (values.currentSoc < 0 || values.currentSoc > 100 || values.targetSoc < 1 || values.targetSoc > 100) {
    return "电量必须在 0% 到 100% 之间。";
  }
  if (values.targetSoc <= values.currentSoc) {
    return "当前电量已经达到目标了。";
  }
  if (values.slowAmps >= values.maxAmps) {
    return "慢充电流要小于快充电流。";
  }
  if (values.minAmps <= 0 || values.slowAmps <= 0 || values.maxAmps <= 0 || values.fullChargeHours <= 0) {
    return "校准设置都需要是正数。";
  }
  if (values.taperStartSoc < 50 || values.taperStartSoc >= 100 || values.fullRateFactor < 0.2 || values.fullRateFactor > 1) {
    return "减速设置需要合理：开始减速电量 50-99%，满电速度系数 0.2-1。";
  }
  return "";
}

function calculate() {
  const values = readValues();
  const validationError = validateValues(values);

  if (validationError) {
    showError(validationError);
    return;
  }

  clearError();

  const targetOptions = buildTargetTimeOptions(values);
  availableTargetTimes = targetOptions.options;

  if (!availableTargetTimes.length) {
    showError("没有可选完成时间，请检查电量或校准设置。");
    return;
  }

  if (
    !selectedTargetTime ||
    selectedTargetTime.getTime() < targetOptions.fastestFinish.getTime() - 1000 ||
    selectedTargetTime.getTime() > targetOptions.slowestFinish.getTime() + 1000
  ) {
    selectedTargetTime = availableTargetTimes[0].date;
  }

  const selectedKey = optionKey(selectedTargetTime);
  const groups = groupTargetTimeOptions(availableTargetTimes, values.now);
  renderTargetTimeOptions(groups, selectedKey);

  output.timeSummary.textContent = `可选范围：最快 ${fmtDateTime(targetOptions.fastestFinish)}，最慢 ${fmtDateTime(targetOptions.slowestFinish)}。`;

  const availableMinutes = minutesBetween(values.now, selectedTargetTime);
  const neededAmps = ampsNeededForWindow(
    values.currentSoc,
    values.targetSoc,
    availableMinutes,
    values.fullChargeHours,
    values.taperStartSoc,
    values.fullRateFactor,
  );
  const wholeAmp = Math.min(values.maxAmps, Math.max(values.minAmps, Math.ceil(neededAmps)));
  const recommendation = {
    type: "average",
    title: "现在只设一次电流",
    pill: sameMinute(selectedTargetTime, targetOptions.fastestFinish) ? "最快" : "最少操作",
    action: `${wholeAmp}A`,
    result: `${fmtClock(selectedTargetTime)} 到 ${values.targetSoc.toFixed(0)}%`,
    note: `理论平均值是 ${neededAmps.toFixed(1)}A。车上设 ${wholeAmp}A 就不用中途切换；可选按钮只覆盖 ${values.maxAmps}A 到 ${values.slowAmps}A 能做到的时间。`,
    copyText: `现在设 ${wholeAmp}A，预计 ${fmtClock(selectedTargetTime)} 到 ${values.targetSoc.toFixed(0)}%。理论平均值 ${neededAmps.toFixed(1)}A。`,
  };

  renderRecommendation(recommendation);

  const fastSlowPlan = buildFastSlowPlan({
    ...values,
    availableMinutes,
    targetTime: selectedTargetTime,
  });

  if (fastSlowPlan) {
    output.switchCard.hidden = false;
    output.switchPill.textContent = fastSlowPlan.pill;
    output.switchTimeline.innerHTML = fastSlowPlan.timeline.join("");
    output.switchNote.textContent = fastSlowPlan.note;
    output.switchCalendarButton.hidden = !fastSlowPlan.reminder;
    output.switchCalendarButton.textContent = "创建切换提醒";
  } else {
    output.switchCard.hidden = true;
  }

  currentPlan = {
    recommendation,
    fastSlowPlan,
  };
}

output.targetTimeGroups.addEventListener("click", (event) => {
  const button = event.target.closest("[data-time]");
  if (!button) return;
  selectedTargetTime = new Date(Number.parseInt(button.dataset.time, 10));
  calculate();
});

output.calendarButton.addEventListener("click", () => {
  downloadCalendar(currentPlan?.recommendation.reminder);
});

output.switchCalendarButton.addEventListener("click", () => {
  downloadCalendar(currentPlan?.fastSlowPlan?.reminder);
});

output.copyButton.addEventListener("click", () => {
  copyText(currentPlan?.recommendation.copyText);
});

form.addEventListener("input", () => {
  selectedTargetTime = null;
  calculate();
});
calculate();

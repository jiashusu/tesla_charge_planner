#!/usr/bin/env python3
"""
Plan Model 3 home charging without touching the Tesla account.

The defaults are tuned to the user's Tesla app screenshots:
32A home charging, with stronger taper above 82% SOC.
"""

from __future__ import annotations

import argparse
import math
import re
from datetime import datetime, timedelta


def parse_time(value: str, now: datetime) -> datetime:
    value = value.strip()
    formats = ("%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M", "%m-%d %H:%M", "%H:%M")

    for fmt in formats:
        try:
            parsed = datetime.strptime(value, fmt)
        except ValueError:
            continue

        if fmt == "%H:%M":
            parsed = parsed.replace(year=now.year, month=now.month, day=now.day)
            if parsed <= now:
                parsed += timedelta(days=1)
            return parsed

        if fmt == "%m-%d %H:%M":
            parsed = parsed.replace(year=now.year)
            if parsed <= now:
                parsed = parsed.replace(year=now.year + 1)
            return parsed

        return parsed

    raise argparse.ArgumentTypeError(
        "time must look like '23:50', '05-06 23:50', or '2026-05-06 23:50'"
    )


def parse_duration(value: str) -> float:
    value = value.strip().lower()
    if not value:
        raise argparse.ArgumentTypeError("duration cannot be empty")

    clock_match = re.fullmatch(r"(\d+):(\d{1,2})", value)
    if clock_match:
        hours = int(clock_match.group(1))
        minutes = int(clock_match.group(2))
        if minutes >= 60:
            raise argparse.ArgumentTypeError("duration minutes must be below 60")
        return hours * 60 + minutes

    total = 0.0
    matched = False
    for amount, unit in re.findall(r"(\d+(?:\.\d+)?)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)", value):
        matched = True
        amount_float = float(amount)
        if unit.startswith("h"):
            total += amount_float * 60
        else:
            total += amount_float

    if matched:
        return total

    try:
        return float(value) * 60
    except ValueError as exc:
        raise argparse.ArgumentTypeError("duration must look like '8h', '7h30m', '7:30', or '8'") from exc


def fmt_duration(minutes: float) -> str:
    sign = "-" if minutes < 0 else ""
    minutes = abs(int(round(minutes)))
    hours, mins = divmod(minutes, 60)
    if hours and mins:
        return f"{sign}{hours}h {mins}m"
    if hours:
        return f"{sign}{hours}h"
    return f"{sign}{mins}m"


def fmt_time(value: datetime) -> str:
    return value.strftime("%Y-%m-%d %H:%M")


def rate_factor_at_soc(soc: float, taper_start_soc: float, full_rate_factor: float) -> float:
    if soc <= taper_start_soc:
        return 1
    progress = min(1, max(0, (soc - taper_start_soc) / (100 - taper_start_soc)))
    return 1 - progress * (1 - full_rate_factor)


def base_pct_per_minute(amps: float, full_charge_hours_at_30a: float) -> float:
    return amps / 30 / (full_charge_hours_at_30a * 60 / 100)


def minutes_for_soc_range(
    start_soc: float,
    target_soc: float,
    amps: float,
    full_charge_hours_at_30a: float,
    taper_start_soc: float,
    full_rate_factor: float,
) -> float:
    if target_soc <= start_soc:
        return 0
    base_rate = base_pct_per_minute(amps, full_charge_hours_at_30a)
    total_minutes = 0.0
    soc = start_soc
    step = 0.05

    while soc < target_soc - 0.00001:
        next_soc = min(target_soc, soc + step)
        mid_soc = (soc + next_soc) / 2
        effective_rate = base_rate * rate_factor_at_soc(mid_soc, taper_start_soc, full_rate_factor)
        total_minutes += (next_soc - soc) / effective_rate
        soc = next_soc

    return total_minutes


def soc_after_minutes(
    start_soc: float,
    minutes: float,
    amps: float,
    full_charge_hours_at_30a: float,
    taper_start_soc: float,
    full_rate_factor: float,
) -> float:
    low = start_soc
    high = 100.0
    for _ in range(40):
        mid = (low + high) / 2
        needed = minutes_for_soc_range(
            start_soc, mid, amps, full_charge_hours_at_30a, taper_start_soc, full_rate_factor
        )
        if needed <= minutes:
            low = mid
        else:
            high = mid
    return low


def amps_needed_for_window(
    start_soc: float,
    target_soc: float,
    available_minutes: float,
    full_charge_hours_at_30a: float,
    taper_start_soc: float,
    full_rate_factor: float,
) -> float:
    minutes_at_30a = minutes_for_soc_range(
        start_soc, target_soc, 30, full_charge_hours_at_30a, taper_start_soc, full_rate_factor
    )
    return 30 * minutes_at_30a / available_minutes


def prompt_float(label: str, default: float | None = None) -> float:
    suffix = f" [{default:g}]" if default is not None else ""
    while True:
        raw = input(f"{label}{suffix}: ").strip()
        if not raw and default is not None:
            return default
        try:
            return float(raw)
        except ValueError:
            print("请输入数字，比如 42 或 95。")


def prompt_duration(label: str) -> float:
    while True:
        raw = input(f"{label}，比如 8h / 7h30m / 7:30: ").strip()
        try:
            return parse_duration(raw)
        except argparse.ArgumentTypeError as exc:
            print(exc)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Tesla Model 3 charging planner. Does not call Tesla APIs.",
    )
    parser.add_argument("--current", type=float, help="Current battery SOC, e.g. 54")
    parser.add_argument("--target", type=float, default=100, help="Target SOC, e.g. 90 or 100")
    parser.add_argument("--duration", help="How long from now to target, e.g. '8h', '7h30m', '7:30'")
    parser.add_argument("--pickup", help="Optional pickup/end time, e.g. '23:50' or '2026-05-06 23:50'")
    parser.add_argument("--now", help="Override current time for testing, e.g. '2026-05-06 07:00'")
    parser.add_argument("--full-charge-hours", type=float, default=6.7, help="Base speed calibration hours at 30A")
    parser.add_argument("--min-amps", type=int, default=5, help="Lowest amperage you can set")
    parser.add_argument("--max-amps", type=int, default=32, help="Highest amperage you normally use")
    parser.add_argument("--slow-amps", type=int, default=5, help="Slow charging amperage after switch SOC")
    parser.add_argument("--taper-start-soc", type=float, default=82, help="SOC where charging starts to slow")
    parser.add_argument("--full-rate-factor", type=float, default=0.20, help="Rate factor at 100%% SOC")
    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()

    real_now = datetime.now().replace(second=0, microsecond=0)
    now = parse_time(args.now, real_now) if args.now else real_now

    if args.current is None:
        args.current = prompt_float("现在电量百分比")
    if args.duration is None and args.pickup is None:
        args.duration = f"{prompt_duration('希望多久后充到目标') / 60:g}h"

    if args.duration:
        available_minutes = parse_duration(args.duration)
        pickup = now + timedelta(minutes=available_minutes)
    else:
        pickup = parse_time(args.pickup, now)
        available_minutes = (pickup - now).total_seconds() / 60

    delta = args.target - args.current

    if not 0 <= args.current <= 100 or not 0 <= args.target <= 100:
        parser.error("--current and --target must be between 0 and 100")
    if args.target <= args.current:
        print(f"现在 {args.current:.1f}%，目标 {args.target:.1f}%，已经够了。建议把充电上限设到目标值即可。")
        return 0
    if available_minutes <= 0:
        parser.error("--duration must be positive, or --pickup must be in the future")
    if args.slow_amps >= args.max_amps:
        parser.error("--slow-amps must be lower than --max-amps")
    if not 50 <= args.taper_start_soc < 100:
        parser.error("--taper-start-soc must be between 50 and 99")
    if not 0.2 <= args.full_rate_factor <= 1:
        parser.error("--full-rate-factor must be between 0.2 and 1")

    print("Tesla 充电计划")
    print(f"现在时间: {fmt_time(now)}")
    print(f"目标时间: {fmt_time(pickup)}（还有 {fmt_duration(available_minutes)}）")
    print(f"电量目标: {args.current:.1f}% -> {args.target:.1f}%（需要 +{delta:.1f}%）")
    print(f"校准模型: 按截图校准，基础速度参数 30A 约 {args.full_charge_hours:.1f}h")
    print(f"高电量减速: {args.taper_start_soc:.0f}% 后逐步变慢，100% 时约 {args.full_rate_factor:.2f}x")
    print()

    needed_amps = amps_needed_for_window(
        args.current,
        args.target,
        available_minutes,
        args.full_charge_hours,
        args.taper_start_soc,
        args.full_rate_factor,
    )
    whole_amp = math.ceil(needed_amps)

    print(f"方案 1：{args.max_amps}A 先冲，再切到 {args.slow_amps}A")
    slow_only_minutes = minutes_for_soc_range(
        args.current,
        args.target,
        args.slow_amps,
        args.full_charge_hours,
        args.taper_start_soc,
        args.full_rate_factor,
    )
    fast_only_minutes = minutes_for_soc_range(
        args.current,
        args.target,
        args.max_amps,
        args.full_charge_hours,
        args.taper_start_soc,
        args.full_rate_factor,
    )
    if slow_only_minutes <= available_minutes:
        slow_minutes = slow_only_minutes
        start = pickup - timedelta(minutes=slow_minutes)
        print(f"- 只用 {args.slow_amps}A 都会太快。建议 {fmt_time(start)} 开始充，全程 {args.slow_amps}A。")
        print(f"- 如果必须现在开始，{args.slow_amps}A 会提前约 {fmt_duration(available_minutes - slow_minutes)} 到 {args.target:.1f}%。")
    elif fast_only_minutes > available_minutes:
        max_possible = min(
            100,
            soc_after_minutes(
                args.current,
                available_minutes,
                args.max_amps,
                args.full_charge_hours,
                args.taper_start_soc,
                args.full_rate_factor,
            ),
        )
        print(f"- 时间不够。全程 {args.max_amps}A 到目标时间也大概只有 {max_possible:.1f}%。")
    else:
        low = 0.0
        high = fast_only_minutes
        for _ in range(40):
            mid = (low + high) / 2
            mid_soc = soc_after_minutes(
                args.current,
                mid,
                args.max_amps,
                args.full_charge_hours,
                args.taper_start_soc,
                args.full_rate_factor,
            )
            total_minutes = mid + minutes_for_soc_range(
                mid_soc,
                args.target,
                args.slow_amps,
                args.full_charge_hours,
                args.taper_start_soc,
                args.full_rate_factor,
            )
            if total_minutes > available_minutes:
                low = mid
            else:
                high = mid
        fast_minutes = high
        switch_time = now + timedelta(minutes=fast_minutes)
        switch_soc = soc_after_minutes(
            args.current,
            fast_minutes,
            args.max_amps,
            args.full_charge_hours,
            args.taper_start_soc,
            args.full_rate_factor,
        )
        print(f"- 现在设 {args.max_amps}A。")
        print(f"- 到 {fmt_time(switch_time)}，电量约 {switch_soc:.1f}% 时，切到 {args.slow_amps}A。")
        print(f"- 之后保持 {args.slow_amps}A，理论上 {fmt_time(pickup)} 到 {args.target:.1f}%。")

    print()
    print("方案 2：全程保持一个平均电流")
    if needed_amps <= args.min_amps:
        slow_minutes = minutes_for_soc_range(
            args.current,
            args.target,
            args.min_amps,
            args.full_charge_hours,
            args.taper_start_soc,
            args.full_rate_factor,
        )
        start = pickup - timedelta(minutes=slow_minutes)
        print(f"- 需要的平均电流约 {needed_amps:.1f}A，低于车上最小 {args.min_amps}A。")
        print(f"- 建议 {fmt_time(start)} 开始充，全程 {args.min_amps}A。")
    elif needed_amps <= args.max_amps:
        print(f"- 现在开始充，设 {whole_amp}A，理论上到目标时间前后到 {args.target:.1f}%。")
        print(f"- 如果只想保守一点，设 {max(args.min_amps, whole_amp - 1)}A 会更接近但可能略低。")
    else:
        max_possible = min(
            100,
            soc_after_minutes(
                args.current,
                available_minutes,
                args.max_amps,
                args.full_charge_hours,
                args.taper_start_soc,
                args.full_rate_factor,
            ),
        )
        print(f"- 时间不够。即使用 {args.max_amps}A，到目标时间大概只有 {max_possible:.1f}%。")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())

"""工作流字段的取值对齐。

模型给的值经常和字段的真实取值差一点（下拉框把「16:9 (Widescreen)」写成「16:9」、
数字写成字符串），这里统一校准；对不上就带着合法值报错，别把非法值送出去。
"""


# 下拉框选项回给模型时的上限：模型文件名这类字段可能有几十上百个选项，
# 原样塞进上下文只会白占 token，够它认出该填哪个就行
_SELECT_MAX_OPTIONS = 24


def _norm(text):
    """归一化用于比较：去掉空白和常见分隔符差异，全部小写。

    「16:9 (Widescreen)」和「16:9 Cinematic Widescreen」要能对上——
    模型经常把括号里的说明改写成别的词，字面比较必然失败。
    """
    return "".join(ch for ch in str(text).lower() if ch.isalnum())


def _match_option(text, options):
    """把模型给的下拉值对齐到真实选项，由严到宽四轮。返回选项原文或 None。

    1. 原文完全相同
    2. 归一化后相同（只差空格 / 大小写 / 标点）
    3. 一方是另一方的前缀：「16:9」→「16:9 (Widescreen)」
    4. 按「主标识」匹配：取开头的数字比（16:9 / 9:16 / 4:3），
       说明文字不同也能认出来，这是「16:9 Cinematic Widescreen」那类写法的兜底
    一批里有多个候选就不猜，宁可报错让模型重读选项。
    """
    if not options:
        return None
    raw = str(text if text is not None else "").strip()
    if raw in options:
        return raw

    probe = _norm(raw)
    if not probe:
        return None

    same = [option for option in options if _norm(option) == probe]
    if len(same) == 1:
        return same[0]

    # 「16:9」这种只写了前半截的
    hits = [o for o in options if _norm(o).startswith(probe) or probe.startswith(_norm(o))]
    if len(hits) == 1:
        return hits[0]

    # 主标识：第一个冒号前的数字 + 冒号后紧跟的数字，例如 16:9
    def head(value):
        digits = "".join(ch for ch in str(value) if ch.isdigit() or ch == ":")
        return digits.split("-")[0]

    by_head = [o for o in options if head(o) and head(o) == head(raw)]
    if len(by_head) == 1:
        return by_head[0]
    return None


def _fit_field_value(field, value, options=None):
    """把模型给的值对齐到字段的真实取值，返回 (value, error)。

    下拉框的值必须和选项原文一致：模型很常见地把「16:9 (Widescreen)」写成「16:9」，
    直接写进工作流会被 ComfyUI 的校验拒掉，而且报错里看不出是哪个字段。
    这里先做一次宽松匹配，匹配不上就带着合法值直接报错，别把非法值送出去。

    options 是 ComfyUI /object_info 给的真实选项：字段配置里存的选项可能已经过期
    （节点更新后多几项少几项），有真值就用真值，没有才退回字段配置里那份。
    """
    kind = str(field.get("type") or "")
    label = field.get("label") or field.get("key") or ""

    if kind == "select":
        live = [str(option) for option in (options or [])]
        stored = [str(option) for option in (field.get("options") or [])]
        # 以 ComfyUI 的真实选项为准；它拿不到时才用存下来的
        allowed = live or stored
        if not allowed:
            return value, None
        matched = _match_option(value, allowed)
        if matched is not None:
            return matched, None
        return None, (
            f"「{label}」不接受「{value}」，只能取：{'、'.join(allowed[:_SELECT_MAX_OPTIONS])}"
            "（这个值没法自动修正，直接从上面对应的原文里挑一个填，不要重复提交同一个值）"
        )

    if kind in ("number", "slider", "random") and isinstance(value, str):
        text = value.strip()
        if not text:
            return value, None
        try:
            number = float(text)
        except ValueError:
            return None, f"「{label}」需要数字，收到「{text}」"
        return (int(number) if number.is_integer() else number), None

    if kind in ("text", "textarea") and not isinstance(value, str):
        return str(value), None
    return value, None

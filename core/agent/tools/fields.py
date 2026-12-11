"""工作流字段的取值对齐。

模型给的值经常和字段的真实取值差一点（下拉框把「16:9 (Widescreen)」写成「16:9」、
数字写成字符串），这里统一校准；对不上就带着合法值报错，别把非法值送出去。
"""


# 下拉框选项回给模型时的上限：模型文件名这类字段可能有几十上百个选项，
# 原样塞进上下文只会白占 token，够它认出该填哪个就行
_SELECT_MAX_OPTIONS = 24


def _fit_field_value(field, value):
    """把模型给的值对齐到字段的真实取值，返回 (value, error)。

    下拉框的值必须和选项原文一致：模型很常见地把「16:9 (Widescreen)」写成「16:9」，
    直接写进工作流会被 ComfyUI 的校验拒掉，而且报错里看不出是哪个字段。
    这里先做一次宽松匹配，匹配不上就带着合法值直接报错，别把非法值送出去。
    """
    kind = str(field.get("type") or "")
    label = field.get("label") or field.get("key") or ""

    if kind == "select":
        options = [str(option) for option in (field.get("options") or [])]
        if not options:
            return value, None
        text = str(value if value is not None else "").strip()
        if text in options:
            return text, None
        probe = text.lower().replace(" ", "")
        for option in options:
            if option.lower().replace(" ", "") == probe:
                return option, None
        # 只写了前半截（16:9）时补全成选项原文；有多个候选就不猜了
        hits = [o for o in options if probe and o.lower().replace(" ", "").startswith(probe)]
        if len(hits) == 1:
            return hits[0], None
        return None, f"「{label}」不接受「{text}」，只能取：{'、'.join(options[:_SELECT_MAX_OPTIONS])}"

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

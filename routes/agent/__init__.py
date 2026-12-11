"""AI 助手接口：会话、画布快照、服务配置、SSE 对话、写类工具回传、技能包。

handler 按职责分在同目录下，路由注册统一在 routes/__init__.py。
"""

from .chat import agent_chat, stop_agent_task
from .config import get_agent_config, list_models, save_agent_config
from .sessions import (
    create_session,
    delete_session,
    get_session,
    list_sessions,
    save_session,
)
from .skills import (
    commit_skill,
    delete_skill,
    get_skill_detail,
    get_skill_file,
    install_skill,
    list_skills,
    update_skill,
)
from .snapshot import get_canvas_snapshot, save_canvas_snapshot
from .state import drop_canvas_snapshot
from .tool_result import agent_tool_result

__all__ = [
    "agent_chat",
    "agent_tool_result",
    "commit_skill",
    "create_session",
    "delete_session",
    "delete_skill",
    "drop_canvas_snapshot",
    "get_agent_config",
    "get_canvas_snapshot",
    "get_session",
    "get_skill_detail",
    "get_skill_file",
    "install_skill",
    "list_models",
    "list_sessions",
    "list_skills",
    "save_agent_config",
    "save_canvas_snapshot",
    "save_session",
    "stop_agent_task",
    "update_skill",
]

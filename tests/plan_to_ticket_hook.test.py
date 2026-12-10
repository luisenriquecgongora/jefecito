"""Plan-to-ticket hook parsing: python tests/plan_to_ticket_hook.test.py"""
import importlib.util
import pathlib
import unittest

_spec = importlib.util.spec_from_file_location("plan_hook", pathlib.Path(__file__).resolve().parent.parent / "scripts" / "agent-hooks" / "plan_to_ticket.py")
hook = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(hook)


class PlanFromEvent(unittest.TestCase):
    def test_exit_plan_mode(self):
        self.assertEqual(hook.plan_from_event({"tool_name": "ExitPlanMode", "tool_input": {"plan": "# P"}}), "# P")

    def test_other_tools_and_bad_input(self):
        self.assertEqual(hook.plan_from_event({"tool_name": "Write", "tool_input": {"plan": "x"}}), "")
        self.assertEqual(hook.plan_from_event({"tool_name": "ExitPlanMode", "tool_input": {}}), "")
        self.assertEqual(hook.plan_from_event(None), "")

    def test_cli_path_points_at_repo_cli(self):
        self.assertTrue(hook.CLI.is_file())


if __name__ == "__main__":
    unittest.main()

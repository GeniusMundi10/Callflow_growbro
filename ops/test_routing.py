import importlib.util
import os
from pathlib import Path
import unittest
from unittest.mock import patch
os.environ.setdefault('SUPABASE_URL','https://fixture.test')
os.environ.setdefault('SUPABASE_SECRET_KEY','fixture-key')
spec=importlib.util.spec_from_file_location('worker',Path(__file__).with_name('routing_sync_worker.py'))
w=importlib.util.module_from_spec(spec);spec.loader.exec_module(w)
class RoutingTests(unittest.TestCase):
 def test_expired_claim_is_recovered_without_new_queue_insert(self):
  request={'id':'expired','attempts':1}
  with patch.object(w,'supabase',return_value=[request]) as api,patch.object(w,'update_request') as update:
   self.assertEqual(w.claim_one(),request);self.assertIn('status=eq.applying',api.call_args.args[1]);update.assert_called_once()
 def test_endpoint_reuse_from_history_rejects_other_agent_owner(self):
  with patch.object(w,'supabase',side_effect=[[],[{'web_username':'ETL_Corb_7'}],[{'agent_id':'different-agent'}]]):
   with self.assertRaisesRegex(RuntimeError,'unique browser endpoint'):w.web_username_for_agent('new-agent','unsafe-fallback')
 def test_unassigned_historical_endpoint_can_be_restored(self):
  with patch.object(w,'supabase',side_effect=[[],[{'web_username':'ETL_Corb_7'}],[]]):self.assertEqual(w.web_username_for_agent('new-agent'),'ETL_Corb_7')
 def test_mobile_priority_never_consumes_browser_endpoint(self):
  request={'requested_agent_id':'new','requested_agent_name':'New','requested_agent_mobile':'9000000000'}
  old=[{'agent_id':'old','ring_seconds':20},{'agent_id':'new','ring_seconds':15},{'agent_id':'third','ring_seconds':30}]
  with patch.object(w,'get_priority_targets',return_value=old),patch.object(w,'active_delivery_for_agent',return_value='mobile'),patch.object(w,'supabase',side_effect=[[{'id':'new','full_name':'New','mobile':'9000000000','active':True}],[{'id':'third','full_name':'Third','mobile':'9000000001','active':True}]]),patch.object(w,'web_username_for_agent') as username:
   result=w.resolve_priority_targets(request,{'id':'route'});self.assertEqual([x['agent_id'] for x in result],['new','third']);username.assert_not_called()
 def test_full_priority_match_checks_ring_time(self):
  target={'priority':1,'agent_name':'New','agent_mobile':'9000000000','delivery_mode':'web','web_username':'ETL_Corb_7','ring_seconds':15,'enabled':True}
  self.assertTrue(w.priority_targets_match({'priority_targets':[target]},[target]));self.assertFalse(w.priority_targets_match({'priority_targets':[{**target,'ring_seconds':30}]},[target]))
 def test_mobile_primary_omits_web_username(self):
  target={'priority':1,'agent_id':'a','agent_name':'New','agent_mobile':'9000000000','delivery_mode':'mobile','web_username':'','ring_seconds':15,'enabled':True}
  route={'did_e164':'+911144454641','source_name':'src','web_username':'ETL_Corb_2','record_call':True,'enabled':True}
  done=type('R',(),{'returncode':0,'stdout':'{"success":true,"failed_records":0}','stderr':''})()
  with patch.object(w.subprocess,'run',return_value=done) as run:
   w.run_management({},route,[target]);command=run.call_args.args[0]
  self.assertNotIn('--web-username',command)
if __name__=='__main__':unittest.main()

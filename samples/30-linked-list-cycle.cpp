// input: head = [3,2,0,-4], pos = 1
// input: head = [1,2], pos = 0
// input: head = [1], pos = -1
// expected: true
// expected: true
// expected: false
class Solution {
public:
    bool hasCycle(ListNode *head) {
        ListNode* slow = head;
        ListNode* fast = head;
        while (fast && fast->next) {
            slow = slow->next;
            fast = fast->next->next;
            if (slow == fast) return true;
        }
        return false;
    }
};

// input: head = [1,2,3,4,5]
// input: head = [1,2,3,4,5,6]
// expected: [3,4,5]
// expected: [4,5,6]
class Solution {
public:
    ListNode* middleNode(ListNode* head) {
        ListNode* slow = head;
        ListNode* fast = head;
        while (fast && fast->next) {
            slow = slow->next;
            fast = fast->next->next;
        }
        return slow;
    }
};

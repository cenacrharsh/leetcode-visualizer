// input: lists = [[1,4,5],[1,3,4],[2,6]]
// input: lists = []
// expected: [1,1,2,3,4,4,5,6]
// expected: []
class Solution {
    struct ByValue {
        bool operator()(ListNode* a, ListNode* b) { return a->val > b->val; }
    };
public:
    ListNode* mergeKLists(vector<ListNode*>& lists) {
        priority_queue<ListNode*, vector<ListNode*>, ByValue> heap;
        for (ListNode* head : lists) if (head) heap.push(head);
        ListNode dummy(0);
        ListNode* tail = &dummy;
        while (!heap.empty()) {
            ListNode* node = heap.top();
            heap.pop();
            tail->next = node;
            tail = node;
            if (node->next) heap.push(node->next);
        }
        return dummy.next;
    }
};

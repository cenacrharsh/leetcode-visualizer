// input: nums = [3,2,4], target = 6
// expected: [1,2]
// expect-mismatch
class Solution {
public:
    vector<int> twoSum(vector<int>& nums, int target) {
        unordered_map<int, int> seen;
        for (int i = 0; i < nums.size(); i++) {
            seen[nums[i]] = i;
            if (seen.count(target - nums[i])) return {seen[target - nums[i]], i};
        }
        return {};
    }
};
